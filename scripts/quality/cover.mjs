#!/usr/bin/env node
// Instrument TypeScript before lowering so generated JSX helpers do not
// inflate counts. Seed every file at zero, even when it was never imported.
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compile } from './compile.mjs';
import { coverageGate, fullyCovered } from './thresholds.mjs';
import { totals } from './totals.mjs';
import { changed, summarizeDiff } from './changes.mjs';
import coverage from 'istanbul-lib-coverage';
import { createInstrumenter } from 'istanbul-lib-instrument';
import libReport from 'istanbul-lib-report';
import reports from 'istanbul-reports';
import { settings, root, read, write, beginReport, fingerprint } from './inventory.mjs';

const { values, scope, out: destination, targets, suites, all, jobs } = settings('coverage', {
  html: { type: 'boolean' },
  integration: { type: 'boolean' },
  browser: { type: 'boolean' },
  v2: { type: 'boolean' },
  base: { type: 'string' },
  gate: { type: 'string' },
  inspect: { type: 'boolean' },
});
const { run, out, publish } = beginReport(destination, 'run.json');
const gate = coverageGate(values, scope);
const diff = values.base ? changed(values.base, targets) : null;
const start = fingerprint();
const instrumented = join(run, 'source');
const counts = join(run, 'counts');
mkdirSync(counts);
const map = coverage.createCoverageMap({});
console.log('Measuring %s coverage: %d/%d source files, %d suites', scope, targets.length, all.length, suites.length);
for (const file of targets) {
  const loader = file.endsWith('x') ? 'tsx' : 'ts';
  const parserPlugins = ['typescript', 'importAttributes', 'explicitResourceManagement', 'decorators-legacy'];
  if (loader === 'tsx') parserPlugins.push('jsx');
  const instance = createInstrumenter({ esModules: true, compact: false, parserPlugins });
  const source = instance.instrumentSync(readFileSync(file, 'utf8'), file);
  const data = instance.lastFileCoverage();
  if (!data || data.path !== file) throw Error('Missing instrumentation: ' + file);
  map.addFileCoverage(data);
  const code = compile(source, file);
  write(join(instrumented, file + '.mjs'), code);
}
const runTests = spawnSync(process.execPath, [
  '--experimental-strip-types', '--import', join(import.meta.dirname, 'hooks.mjs'),
  '--test', '--test-timeout=120000', '--test-concurrency=' + jobs, ...suites,
], {
  env: { ...process.env, ISLAND_INSTRUMENTED: instrumented, ISLAND_COVERAGE: counts },
  encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, cwd: root,
});
const log = (runTests.stdout ?? '') + (runTests.stderr ?? '');
write(join(out, 'test.log'), log);
if (runTests.error) throw runTests.error;
const tests = totals(log);
if (runTests.status !== 0 || !tests.passed) {
  console.error('Tests failed, skipped or empty. Check %s', join(out, 'test.log'));
  process.exit(2);
}
console.log('Test results', tests);
let integrationSuites = [];
if (values.integration || values.browser || values.v2) {
  const { integrations } = await import('./integrations.mjs');
  integrationSuites = await integrations({ instrumented, counts, out, browser: values.browser || values.v2, v2: values.v2 });
}
const loaded = new Set();
for (const filename of readdirSync(counts)) {
  const fileHits = read(join(counts, filename));
  for (const [file, hit] of Object.entries(fileHits)) {
    const base = map.fileCoverageFor(file).data;
    for (const group of ['s', 'b', 'f']) {
      const ids = Object.keys(base[group]);
      if (ids.length !== Object.keys(hit[group]).length) throw Error('Invalid count map: ' + file);
      for (const id of ids) {
        const values = group === 'b' ? hit.b[id] : [hit[group][id]];
        if (!Array.isArray(values) || (group === 'b' && values.length !== base.b[id].length)
            || !values.every(n => Number.isSafeInteger(n) && n >= 0)) {
          throw Error('Invalid execution counts in ' + file + ' at ' + group + id);
        }
      }
    }
    loaded.add(file);
    for (const k of ['s', 'f']) for (const id of Object.keys(base[k])) base[k][id] += hit[k][id];
    for (const [id, arms] of Object.entries(base.b)) {
      arms.forEach((n, i) => { arms[i] = n + hit.b[id][i]; });
    }
  }
}
if (loaded.size === 0 || map.files().length !== targets.length) throw Error('Incomplete coverage report.');
console.log('Loaded %d of %d files. Unloaded files remain in the denominator.', loaded.size, targets.length);
if (start !== fingerprint()) throw Error('Project inputs changed during the run.');
const context = libReport.createContext({ dir: out, coverageMap: map, sourceFinder: (file) => readFileSync(resolve(file), 'utf8') });
for (const report of ['json', 'json-summary', 'text-summary', 'lcovonly', ...(values.html ? ['html'] : [])]) {
  reports.create(report).execute(context);
}
const delta = diff ? summarizeDiff(map, diff, out) : undefined;
const summary = map.getCoverageSummary().toJSON();
const ok = fullyCovered(gate === 'changed' ? delta : summary);
publish({ scope, gate, base: diff?.commit, delta, fingerprint: start, targets, suites, tests, integrationSuites, loaded: [...loaded].sort(), unseen: targets.filter(t => !loaded.has(t)), summary, ok });
for (const file of targets.filter(() => targets.length < 12)) {
  const data = map.fileCoverageFor(file);
  const missing = data.getUncoveredLines();
  console.log(file, 'uncovered lines:', missing.join(',') || 'none');
  const arms = [];
  for (const [id, hits] of Object.entries(data.b)) {
    for (let i = 0; i < hits.length; i++) if (hits[i] === 0) {
      const loc = data.branchMap[id].locations[i]?.start;
      arms.push((loc?.line ?? data.branchMap[id].line) + ':' + (loc?.column ?? '-') + '[' + i + ']');
    }
  }
  console.log('Uncovered branch locations:', arms.join(',') || 'none');
}
console.log('Coverage target met (' + gate + '):', ok, values.inspect ? '(report only)' : '');
if (!ok && !values.inspect) process.exitCode = 1;
