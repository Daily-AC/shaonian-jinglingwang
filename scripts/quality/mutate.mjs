#!/usr/bin/env node
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { changed } from './changes.mjs';
import { Stryker } from '@stryker-mutator/core';
import { json, root, settings, fingerprint } from './inventory.mjs';

const { scope, targets, all, out, suites, jobs, values } = settings('mutation', {
  inspect: { type: 'boolean' },
  html: { type: 'boolean' },
  base: { type: 'string' },
  dry: { type: 'boolean' },
});
const inputs = [...targets, ...suites];
const start = fingerprint(inputs);
const run = mkdtempSync(join(out, 'run-'));
const source = join(run, 'source');
const diff = values.base ? changed(values.base, targets) : null;
const selection = diff ? [...diff.ranges].flatMap(([file, ranges]) => ranges.map(([a,b]) => file + ':' + a + '-' + b)) : targets;
if (!selection.length) throw Error('No changed production code in scope');
const plan = { fingerprint: start, scope: diff ? 'changed' : scope, base: diff?.commit, root, targets, suites, source };
process.env.ISLAND_MUTATION_PLAN = join(run, 'plan.json');
json(process.env.ISLAND_MUTATION_PLAN, plan);
console.log('Measuring %s mutations: %d/%d production files, %d test suites', plan.scope, diff?.ranges.size ?? targets.length, all.length, suites.length);
const runner = new Stryker({
  mutate: selection,
  plugins: [join(import.meta.dirname, 'node-runner.mjs')],
  testRunner: 'node-process',
  concurrency: jobs,
  tempDirName: '.shots/stryker-' + process.pid,
  ignorePatterns: ['.agents', '.claude', 'AGENTS.md', '.shots', 'local', 'dist', 'dist-server', '.acceptance/runs', '.env*', 'research', 'docs', 'public', 'node_modules', 'scripts/quality/node_modules'],
  coverageAnalysis: 'perTest',
  disableTypeChecks: false,
  timeoutMS: 6000,
  dryRunTimeoutMinutes: 10,
  dryRunOnly: values.dry ?? false,
  reporters: ['clear-text', 'json', 'progress-append-only', ...(values.html ? ['html'] : [])],
  clearTextReporter: { reportTests: false, reportMutants: false, reportScoreTable: true, logTests: false, logMutants: false },
  jsonReporter: { fileName: join(out, 'mutation.json') },
  htmlReporter: { fileName: join(out, 'mutation.html') },
});
const mutants = await runner.runMutationTest();
if (start !== fingerprint(inputs)) throw Error('Project inputs changed during the run.');
if (!values.dry) {
  const counts = {};
  for (const m of mutants) counts[m.status] = (counts[m.status] ?? 0) + 1;
  const killed = counts.Killed ?? 0;
  const total = mutants.length;
  // A timeout or an instrumentation failure cannot pass this stricter threshold.
  const ok = total > 0 && !counts.RuntimeError && !counts.Ignored && killed * 100 > 95 * total;
  const result = { scope: plan.scope, base: plan.base, fingerprint: start, targets: selection, suites, counts, total, killed, percent: total ? 100 * killed / total : null, ok };
  json(join(out, 'result.json'), result);
  console.log('Strict kills:', killed, '/', total, JSON.stringify(counts), 'pass:', ok, values.inspect ? '(report only)' : '');
  if (!ok && !values.inspect) process.exitCode = 1;
}
