#!/usr/bin/env node
// Regression for the release review tool. Run after verify-ftue-bbox.mjs.
// Exercise real CDP output inside a disposable repo. Never write a project verdict.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../../', import.meta.url));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'review-check-'));
const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
const script = 'scripts/loop/record-review-verdict.mjs';
const shot = '.shots/probe.png';
const tmp = name => path.join(cwd, name);
const capture = name => fs.copyFileSync(path.join(source, '.shots/ftue_hotfix', name), tmp(shot));
let trials = 0;
function run(expected, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  assert.equal(result.status, expected, result.stderr || result.stdout);
  trials++;
}

try {
  fs.mkdirSync(tmp('scripts/loop'), { recursive: true });
  fs.mkdirSync(tmp('.shots'));
  fs.copyFileSync(path.join(source, script), tmp(script));
  fs.writeFileSync(tmp('.gitignore'), '.shots/\n');
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'review-test');
  git('config', 'user.email', 'test@example.invalid');
  git('add', '.gitignore', script);
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  git('commit', '-q', '--allow-empty', '-m', 'implementation', '-m', 'Agent-Session: codex fixture-creator @test');
  git('commit', '-q', '--allow-empty', '-m', 'release notes');
  const check = ['check', '--base', base];
  const details = ['--path', 'test-route', '--summary', 'test-result', '--base', base];
  const write = ['write', '--verdict', 'PASS', ...details, '--shot', shot, '--reviewer'];
  const approve = [...write, 'fixture-reviewer'];
  run(1, ...check);
  fs.writeFileSync(tmp(shot), 'not a screenshot'.repeat(100));
  run(1, ...approve);
  capture('00_splash.png');
  run(1, ...write, 'ui-ux-reviewer');
  run(1, ...write, 'fixture-creator');
  run(1, 'write', '--verdict', 'PASS', ...details, '--reviewer', 'fixture-reviewer');
  run(0, ...approve);
  run(0, ...check);
  run(1, 'check', '--base', 'HEAD~1');
  const dir = tmp('.shots/loop_reports');
  const record = path.join(dir, 'ui-review-' + git('rev-parse', 'HEAD').slice(0, 7) + '.json');
  const good = JSON.parse(fs.readFileSync(record, 'utf8'));
  for (const change of [{ schemaVersion: 1 }, { head: base }, { scope: 'preview' },
    { createdAt: '2020-01-01' }, { createdAt: '2999-01-01' }, { path: '' }, { summary: '' }]) {
    fs.writeFileSync(record, JSON.stringify({ ...good, ...change }));
    run(1, ...check);
  }
  fs.writeFileSync(record, JSON.stringify(good));
  capture('fresh_after_reload.png');
  run(0, ...check); // Re-running FTUE overwrites working files, not the reviewed copy.
  const stored = path.join(dir, 'evidence', good.screenshots[0] + '.png');
  fs.copyFileSync(tmp(shot), stored);
  run(1, ...check);
  fs.unlinkSync(stored);
  run(1, ...check);
  run(0, 'write', '--verdict', 'VETO', ...details, '--reviewer', 'fixture-reviewer');
  run(1, ...check);
  fs.writeFileSync(tmp('uncommitted'), 'dirty');
  run(1, ...approve);
  console.log('Review gate regression cases passed in temporary repository:', trials);
} finally {
  fs.rmSync(cwd, { recursive: true, force: true });
}
