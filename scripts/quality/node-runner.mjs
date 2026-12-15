import { totals, interrupted } from './totals.mjs';
// Stryker test runner for the existing node:test suites. One test ID per
// test file. Each invocation starts a clean process, including module imports.
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { declareClassPlugin, PluginKind } from '@stryker-mutator/api/plugin';
import { DryRunStatus, MutantRunStatus, TestStatus } from '@stryker-mutator/api/test-runner';
import { compile } from './compile.mjs';
import { read, write } from './inventory.mjs';

const config = () => JSON.parse(readFileSync(process.env.ISLAND_MUTATION_PLAN, 'utf8'));
const childHook = join(import.meta.dirname, 'suite-start.mjs');

class NodeProcessRunner {
  capabilities() {
    return { reloadEnvironment: true };
  }
  execute(id, timeout, mutant) {
    const { root, source } = this.plan;
    const start = performance.now();
    // Pass no credentials, deployment variables, login data or npm tokens.
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      LANG: process.env.LANG,
      NODE_COMPILE_CACHE: join(source, '..', 'compile-cache'),
      ISLAND_INSTRUMENTED: source,
      ISLAND_SUITE_ID: id,
    };
    if (mutant !== undefined) env.__STRYKER_ACTIVE_MUTANT__ = String(mutant);
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--import', childHook, id], {
      cwd: root, env, timeout: Math.max(1, Math.ceil(timeout)), killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    });
    const elapsed = performance.now() - start;
    const output = (run.stdout ?? '') + (run.stderr ?? '');
    if (run.error?.code === 'ETIMEDOUT') return { elapsed, timedOut: true };
    if (run.error || run.signal) throw run.error ?? new Error('Suite process terminated: ' + run.signal);
    if (run.status === 0 && !totals(output).passed) {
      throw Error('Missing or skipped tests in ' + id);
    }
    if (run.status && /ERR_MODULE_NOT_FOUND|EADDRINUSE|ERR_WORKER_OUT_OF_MEMORY|FATAL ERROR|ERR_UNKNOWN_FILE_EXTENSION/.test(output)) {
      throw Error('Test infrastructure failed: ' + output.slice(-1200));
    }
    const hits = run.output[3] ? JSON.parse(run.output[3]) : {};
    if (mutant !== undefined) {
      if (hits.id !== String(mutant)) throw Error('Cannot verify active mutant ' + mutant);
      if (!hits.hits) {
        // A non-deterministic call site may have been covered only in the dry
        // run. It is never valid to credit a failure before the mutant ran.
        appendFileSync(join(source, '..', 'unreached.jsonl'), JSON.stringify({ id, mutant }) + '\n');
        if (run.status !== 0) throw Error('A suite failed before the mutation ran: ' + id);
      }
    }
    if (run.status && interrupted(output)) {
      return { elapsed, timedOut: true };
    }
    if (run.status && !totals(output).fail && !hits.crashed) {
      throw Error('Child exited without a failed test or uncaught error: ' + id);
    }
    return {
      elapsed, ok: run.status === 0,
      details: output.slice(Math.max(0, output.indexOf('not ok')), Math.max(0, output.indexOf('not ok')) + 1200),
      hits,
    };
  }
  init() {
    this.plan = config();
  }
  async dryRun(options) {
    // The sandbox contains Stryker's real mutant switches. Load the transformed
    // modules at the original URLs: file-based contract assertions still read
    // the original text, never the inserted mutation helper functions.
    const { root, source, targets, suites } = this.plan;
    if (resolve(root) === process.cwd()) throw Error('Stryker did not isolate the source files.');
    let switched = 0;
    for (const file of targets) {
      const text = readFileSync(file, 'utf8');
      if (text.includes('__stryker__')) switched++;
      write(join(source, file + '.mjs'), compile(text, file));
    }
    if (!switched) throw Error('No mutation switches in sandbox.');
    const tests = [];
    const perTest = {};
    for (const id of suites) {
      const result = this.execute(id, options.timeout);
      if (result.timedOut) return { status: DryRunStatus.Timeout, reason: id };
      tests.push({
        id, name: id, fileName: resolve(root, id), timeSpentMs: Math.ceil(result.elapsed),
        status: result.ok ? TestStatus.Success : TestStatus.Failed,
        ...(result.ok ? {} : { failureMessage: result.details }),
      });
      perTest[id] = result.hits;
    }
    write(join(source, '..', 'dry.json'), JSON.stringify({ tests, perTest }));
    return { status: DryRunStatus.Complete, tests, mutantCoverage: { static: {}, perTest } };
  }
  async mutantRun({ activeMutant, testFilter, timeout, disableBail }) {
    const files = [...(testFilter ?? this.plan.suites)];
    // Try quick, frequently exercised suites first. Never discard a covering
    // suite: a survivor must still pass them all in fresh processes.
    if (files.length > 1) {
      if (!this.baseline) {
        const { tests, perTest } = read(join(this.plan.source, '..', 'dry.json'));
        this.baseline = new Map(tests.map(t => [t.id, { cost: Math.max(1, t.timeSpentMs), hits: perTest[t.id] }]));
      }
      const score = id => {
        const { hits, cost } = this.baseline.get(id);
        return Math.sqrt(Math.min(256, hits[activeMutant.id] ?? 1)) / cost;
      };
      files.sort((a, b) => score(b) - score(a));
    }
    if (!files.length) throw Error('Empty test set passed to the runner.');
    const killedBy = [];
    let failureMessage, nrOfTests = 0, duration = 0, timedOut = false;
    for (const id of files) {
      if (!this.plan.suites.includes(id)) throw Error('Unexpected suite: ' + id);
      const result = this.execute(id, timeout - duration, activeMutant.id);
      nrOfTests++;
      duration += result.elapsed;
      if (result.timedOut) {
        timedOut = true;
        if (duration >= timeout) break;
        continue;
      }
      if (!result.ok) {
        failureMessage ??= result.details;
        killedBy.push(id);
        if (!disableBail) break;
      }
    }
    if (!killedBy.length && timedOut) return { status: MutantRunStatus.Timeout, duration };
    return killedBy.length
      ? { status: MutantRunStatus.Killed, killedBy, failureMessage, nrOfTests, duration }
      : { status: MutantRunStatus.Survived, nrOfTests, duration };
  }
}
export const strykerPlugins = [declareClassPlugin(PluginKind.TestRunner, 'node-process', NodeProcessRunner)];
