import assert from 'node:assert/strict';
import test from 'node:test';
import { coverageGate, fullyCovered, mutationVerdict } from './thresholds.mjs';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginReport } from './inventory.mjs';
import { spawnSync } from 'node:child_process';
import { totals, interrupted } from './totals.mjs';

test('coverage keeps the repository default even when the report includes a diff', () => {
  const base = 'HEAD~1';
  assert.equal(coverageGate({ base }, 'repository'), 'repository');
  assert.equal(coverageGate({ base, gate: 'changed' }, 'repository'), 'changed');
  assert.throws(() => coverageGate({ gate: 'changed' }, 'repository'));
  assert.throws(() => coverageGate({ base, gate: 'changed' }, 'focused'));
  assert.throws(() => coverageGate({ base, gate: 'other' }, 'repository'));
});

test('empty reports and one missing arm fail even when the displayed number could round to 100', () => {
  const statements = { total: 1, covered: 1 };
  const counts = { statements, lines: statements, functions: { total: 0, covered: 0 } };
  const branches = { total: 500000, covered: 499999 };
  assert.equal(fullyCovered({}), false);
  assert.equal(fullyCovered({ ...counts, branches }), false);
  assert.equal(fullyCovered({ ...counts, branches: { ...branches, covered: 500000 } }), true);
  assert.equal(fullyCovered({ ...counts, lines: { covered: 2, total: 1 } }), false);
});

test('strict mutation score is greater than 95, with no credit for timeouts and no invalid jobs', () => {
  const killed = Array(95).fill({ status: 'Killed' });
  const other = ['Timeout', 'NoCoverage', 'Survived', 'Timeout', 'Survived'].map(status => ({ status }));
  const boundary = mutationVerdict([...killed, ...other]);
  assert.deepEqual([boundary.killed, boundary.total, boundary.percent, boundary.ok], [95, 100, 95, false]);
  assert.equal(mutationVerdict([]).ok, false);
  assert.equal(mutationVerdict([...killed, ...other.slice(1)]).ok, true);
  for (const status of ['RuntimeError', 'Ignored', 'CompileError', 'Pending']) {
    assert.equal(mutationVerdict([...killed, { status }]).ok, false);
  }
});

test('a partial, empty or incomplete test run never signs off', () => {
  const report = (tests, pass, skipped) => Object.entries({ tests, pass, fail: 0, cancelled: 0, skipped, todo: 0 })
    .map(([key, value]) => '# ' + key + ' ' + value).join('\n');
  assert.equal(totals(report(2, 2, 0)).passed, true);
  assert.equal(totals(report(2, 1, 1)).passed, false);
  assert.equal(totals(report(0, 0, 0)).passed, false);
  assert.equal(totals('TAP version 13\n').passed, false);
});

test('native TAP timeout and abandoned promise are distinct from a failed assertion', () => {
  function run(statement) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import test from 'node:test';import assert from 'node:assert/strict';" + statement],
      { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 5000 });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 1);
    return child.stdout;
  }
  const deadline = run("test('slow', { timeout: 15 }, () => new Promise(done => setTimeout(done, 45)));");
  const abandoned = run("test('unresolved', () => new Promise(() => {}));");
  const failure = run("test('timeout label', () => assert.equal('timeout', 'no reply'));");
  assert.equal(interrupted(deadline), true);
  assert.equal(interrupted(abandoned), true);
  assert.equal(interrupted(failure), false);
  assert.equal(totals(failure).fail, 1);
});

test('an empty file counted by Node cannot make CI or the coverage job green', t => {
  const dir = mkdtempSync(join(tmpdir(), 'empty-island-suite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'placeholder.test.mjs');
  writeFileSync(file, 'export const loaded = true;');
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file],
    { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 10000 });
  assert.equal(run.status, 0);
  assert.equal(totals(run.stdout).emptyFile, true);
  assert.equal(totals(run.stdout).passed, false);
});

test('a failed or unfinished run invalidates the previous summary while preserving its evidence', t => {
  const dir = mkdtempSync(join(tmpdir(), 'island-checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const summary = path => JSON.parse(readFileSync(join(path, 'run.json'), 'utf8'));
  const first = beginReport(dir, 'run.json');
  first.publish({ ok: true });
  assert.equal(summary(dir).ok, true);
  const slow = beginReport(dir, 'run.json');
  const newer = beginReport(dir, 'run.json');
  assert.equal(summary(dir).ok, false);
  assert.equal(summary(dir).status, 'incomplete');
  slow.publish({ ok: true });
  assert.equal(summary(dir).ok, false);
  assert.equal(summary(first.out).ok, true);
  newer.publish({ ok: false });
  assert.equal(summary(dir).status, 'complete');
  assert.equal(summary(dir).ok, false);
});
