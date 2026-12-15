import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const root = process.cwd();
export function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const file = join(dir, item.name);
    if (item.name === 'node_modules' || item.name === '.git') return [];
    return item.isDirectory() ? walk(file) : item.isFile() ? [file] : [];
  });
}
export function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
export const json = (path, data) => write(path, JSON.stringify(data) + '\n');
export const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const hash = (data) => createHash('sha256').update(data).digest('hex');

export function settings(name, options = {}) {
  const { values } = parseArgs({
    options: {
      file: { type: 'string', multiple: true },
      suite: { type: 'string', multiple: true },
      out: { type: 'string', default: '.shots/quality/' + name },
      jobs: { type: 'string', default: '1' },
      ...options,
    },
  });
  const all = ['src', 'server', 'shared'].flatMap(walk).filter((f) =>
    /\.[cm]?[jt]sx?$/.test(f) && !/\.d\.[cm]?ts$/.test(f),
  ).sort();
  const includes = (file, folder) => {
    const path = relative(root, resolve(folder));
    return path === file || file.startsWith(path + '/');
  };
  const targets = values.file ? all.filter((f) => values.file.some((p) => includes(f, p))) : all;
  for (const p of values.file ?? []) {
    if (!targets.some((file) => includes(file, p))) throw Error('No production source found for ' + p);
  }
  const tests = ['tests', 'scripts/quality'].flatMap(walk).filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f)).sort();
  const suites = values.suite ? tests.filter((f) => values.suite.some((p) => includes(f, p))) : tests;
  if (!all.length || !targets.length || !suites.length) throw Error('Run from the repository root with real tests.');
  for (const p of values.suite ?? []) {
    if (!suites.some((file) => includes(file, p))) throw Error('No tests found for ' + p);
  }
  const jobs = Number(values.jobs);
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 32) throw Error('Invalid number of workers');
  if (process.platform === 'darwin' && name !== 'verify') {
    if (jobs !== 1) throw Error('Local measurements allow one worker only');
    if (name === 'mutation' && targets.length !== 1) {
      throw Error('Use --file with one source file on macOS. Reserve full mutations for a dedicated runner.');
    }
    if (process.env.SNJLW_GUARD_PID !== String(process.ppid)) {
      const result = spawnSync(process.execPath, [
        join(root, 'scripts/loop/local-budget.mjs'), name,
        process.execPath, ...process.execArgv, ...process.argv.slice(1),
      ], { stdio: 'inherit' });
      if (result.error) throw result.error;
      process.exit(result.status ?? 1);
    }
  }
  const scope = values.file || values.suite ? 'focused' : 'repository';
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  return { values, scope, out, targets, suites, all, jobs };
}

// Enumerate again at the end. A new module, an edited fixture or a changed
// loader invalidates the measurement, even if the suite list stayed the same.
export function fingerprint() {
  const files = [
    'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.server.json', 'releases/changelog.json', 'vite.config.ts', 'public/sw.js',
    ...['src', 'server', 'shared', 'tests', 'scripts'].flatMap(walk)
      .filter(f => /\.(?:[cm]?[jt]sx?|json|css|sql)$/.test(f)),
  ];
  const sha = createHash('sha256');
  for (const file of [...new Set(files)].sort()) {
    sha.update(file).update('\0').update(hash(readFileSync(file))).update('\0');
  }
  return sha.digest('hex');
}

// Every invocation has its own evidence. A failed re-run must not leave
// yesterday's success in the summary read by an operator or CI.
export function beginReport(destination, name) {
  const run = mkdtempSync(join(destination, 'run-'));
  const out = join(run, 'report');
  const latest = join(destination, name);
  const reportDir = relative(destination, out);
  mkdirSync(out);
  const pending = { reportDir, status: 'incomplete', ok: false };
  json(latest, pending);
  console.log('Report:', out);
  const publish = (data, status = 'complete') => {
    const record = { ...data, reportDir, status };
    json(join(out, name), record);
    // Do not let an older, slower run replace the newer result.
    if (read(latest).reportDir === reportDir) json(latest, record);
  };
  return { run, out, publish };
}
