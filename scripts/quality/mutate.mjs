#!/usr/bin/env node
import { join } from 'node:path';
import { mutationVerdict } from './thresholds.mjs';
import { changed } from './changes.mjs';
import { Stryker } from '@stryker-mutator/core';
import { json, beginReport, root, settings, fingerprint } from './inventory.mjs';

const { scope, targets, all, out: destination, suites, jobs, values } = settings('mutation', {
  inspect: { type: 'boolean' },
  html: { type: 'boolean' },
  base: { type: 'string' },
  dry: { type: 'boolean' },
});
const { run, out, publish } = beginReport(destination, 'result.json');
const start = fingerprint();
const source = join(run, 'source');
const diff = values.base ? changed(values.base, targets) : null;
const selection = diff ? [...diff.ranges].flatMap(([file, ranges]) => ranges.map(([a,b]) => file + ':' + a + '-' + b)) : targets;
if (!selection.length) throw Error('No changed production code in scope');
const plan = { fingerprint: start, scope: diff ? (scope === 'focused' ? 'focused-change' : 'changed') : scope, base: diff?.commit, root, targets, suites, source };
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
if (start !== fingerprint()) throw Error('Project inputs changed during the run.');
if (!values.dry) {
  const verdict = mutationVerdict(mutants);
  const { counts, killed, total, ok } = verdict;
  const result = { scope: plan.scope, base: plan.base, fingerprint: start, targets: selection, suites, ...verdict };
  publish(result);
  console.log('Strict kills:', killed, '/', total, JSON.stringify(counts), 'pass:', ok, values.inspect ? '(report only)' : '');
  if (!ok && !values.inspect) process.exitCode = 1;
} else {
  publish({ scope: plan.scope, base: plan.base, fingerprint: start, ok: false }, 'dry');
}
