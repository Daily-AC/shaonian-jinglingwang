import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  computeBackoffDelayMs,
  createSshSession,
  isTransientSshError,
  resolveSshConfig,
  runSshCommand,
  validateProxyJump,
} from '../../loop/ssh-resilience.mjs';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const collectScript = path.join(repoRoot, 'scripts/loop/collect-inbox.mjs');
const summarizeScript = path.join(repoRoot, 'scripts/loop/summarize-spool.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeErr(message, { status = 255, code = undefined, stderr = '' } = {}) {
  const err = new Error(message);
  err.status = status;
  if (code !== undefined) err.code = code;
  err.stderr = stderr;
  return err;
}

test('isTransientSshError accurately separates transient transport/handshake errors from non-transient auth/script errors', () => {
  // Transient errors -> retryable
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'kex_exchange_identification: Connection closed by remote host' })),
    true,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'Connection closed by 198.51.100.10 port 22' })),
    true,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'Connection reset by peer' })),
    true,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'Write failed: Broken pipe' })),
    true,
  );
  assert.equal(
    isTransientSshError(makeErr('spawnSync ssh ETIMEDOUT', { status: null, code: 'ETIMEDOUT' })),
    true,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: '' })),
    true,
  );

  // Non-transient errors -> immediate fail, never retry
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'ops@prod.example: Permission denied (publickey).' })),
    false,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'Host key verification failed.' })),
    false,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 255, stderr: 'REMOTE HOST IDENTIFICATION HAS CHANGED!' })),
    false,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 1, stderr: 'Error: snjlw container not found on prod.example' })),
    false,
  );
  assert.equal(
    isTransientSshError(makeErr('Command failed', { status: 127, stderr: 'bash: docker: command not found' })),
    false,
  );
});

test('createSshSession retries transient kex_exchange_identification failure with backoff+jitter, succeeds, reuses ControlMaster, and cleans up on close', () => {
  const sleeps = [];
  const calls = [];
  const exitCalls = [];
  let transientFailuresLeft = 2;

  const session = createSshSession({
    host: 'prod.example',
    maxRetries: 2,
    backoffMs: 100,
    backoffMaxMs: 500,
    jitterMs: 50,
    randomFn: () => 0.5, // jitter = floor(0.5 * 51) = 25
    sleepFn: (ms) => sleeps.push(ms),
    execFileSyncFn: (_bin, argv) => {
      const cpArg = argv.find((a) => a.startsWith('ControlPath='));
      const sockPath = cpArg ? cpArg.slice('ControlPath='.length) : '';
      if (argv[0] === '-O' && argv[1] === 'exit') {
        exitCalls.push(argv);
        return '';
      }
      calls.push(argv);
      if (transientFailuresLeft > 0) {
        transientFailuresLeft -= 1;
        throw makeErr('ssh failed', {
          status: 255,
          stderr: 'kex_exchange_identification: Connection closed by remote host',
        });
      }
      // Simulate OpenSSH creating the ControlMaster socket on first success.
      if (sockPath && !fs.existsSync(sockPath)) {
        fs.writeFileSync(sockPath, 'mock-socket', 'utf8');
      }
      return '{"ok":true}';
    },
  });

  let controlDir = null;
  try {
    const res1 = session.exec(['bash', '-s'], { input: 'echo ok' });
    controlDir = session.getControlDir();
    assert.equal(res1.stdout, '{"ok":true}');
    assert.equal(res1.meta.attempts, 3);
    assert.equal(res1.meta.retries, 2);
    assert.equal(res1.meta.usedFallback, false);
    assert.equal(res1.meta.finalHost, 'prod.example');
    assert.equal(res1.meta.reusedMaster, false);
    assert.deepEqual(sleeps, [125, 225]); // 100+25, 200+25
    assert.equal(fs.existsSync(controlDir), true);

    // Second call reuses the open ControlMaster socket on attempt 1 with zero retries.
    const res2 = session.exec(['bash', '-s'], { input: 'echo second' });
    assert.equal(res2.meta.attempts, 1);
    assert.equal(res2.meta.retries, 0);
    assert.equal(res2.meta.reusedMaster, true);

    const stats = session.getStats();
    assert.equal(stats.calls, 2);
    assert.equal(stats.totalAttempts, 4);
    assert.equal(stats.totalRetries, 2);
    assert.equal(stats.reusedCalls, 1);
  } finally {
    session.close();
  }

  assert.equal(exitCalls.length, 1, 'close() must invoke ssh -O exit for active ControlMaster socket');
  assert.equal(exitCalls[0][0], '-O');
  assert.equal(exitCalls[0][1], 'exit');
  assert.equal(fs.existsSync(controlDir), false, 'close() must remove temporary ControlMaster directory');
});

test('createSshSession fails immediately on non-transient error without retrying or triggering fallback, and still cleans up temp dir', () => {
  const sleeps = [];
  const calls = [];
  let capturedDir = null;

  assert.throws(
    () => {
      const session = createSshSession({
        host: 'prod.example',
        sshProxyJump: 'jump.example',
        sshFallbackHost: 'prod-alt.example',
        maxRetries: 3,
        backoffMs: 200,
        jitterMs: 0,
        sleepFn: (ms) => sleeps.push(ms),
        execFileSyncFn: (_bin, argv) => {
          calls.push(argv);
          capturedDir = session.getControlDir();
          throw makeErr('auth failed', {
            status: 255,
            stderr: 'ops@198.51.100.10: Permission denied (publickey).',
          });
        },
      });
      try {
        session.exec(['bash', '-s'], { input: 'true' });
      } finally {
        session.close();
      }
    },
    (err) => {
      assert.match(err.message, /Permission denied/);
      assert.equal(err.transient, false);
      assert.equal(err.sshMeta.attempts, 1);
      assert.equal(err.sshMeta.usedFallback, false);
      return true;
    },
  );

  assert.equal(calls.length, 1, 'non-transient error must NOT retry or try fallback routes');
  assert.equal(sleeps.length, 0, 'non-transient error must NOT sleep');
  assert.ok(capturedDir && !fs.existsSync(capturedDir), 'temp ControlMaster dir must be cleaned up on error');
});

test('createSshSession triggers fallback ProxyJump route after primary retries are exhausted and records metadata', () => {
  const sleeps = [];
  const seenRoutes = [];
  let controlDir = null;

  const session = createSshSession({
    host: 'prod.example',
    sshProxyJump: 'jump.example',
    maxRetries: 1,
    backoffMs: 50,
    jitterMs: 0,
    sleepFn: (ms) => sleeps.push(ms),
    execFileSyncFn: (_bin, argv) => {
      if (argv[0] === '-O' && argv[1] === 'exit') return '';
      const jIdx = argv.indexOf('-J');
      const jump = jIdx !== -1 ? argv[jIdx + 1] : '';
      const host = argv[argv.indexOf('--') + 1];
      seenRoutes.push(`${host}${jump ? `@J:${jump}` : ''}`);
      const cpArg = argv.find((a) => a.startsWith('ControlPath='));
      const sockPath = cpArg ? cpArg.slice('ControlPath='.length) : '';

      if (!jump) {
        throw makeErr('primary dropped', {
          status: 255,
          stderr: 'Connection closed by 198.51.100.10 port 22',
        });
      }
      if (sockPath && !fs.existsSync(sockPath)) {
        fs.writeFileSync(sockPath, 'jump-sock', 'utf8');
      }
      return '{"via":"jump"}';
    },
  });

  try {
    const res1 = session.exec(['bash', '-s'], { input: 'echo 1' });
    controlDir = session.getControlDir();
    assert.equal(res1.stdout, '{"via":"jump"}');
    assert.deepEqual(seenRoutes, ['prod.example', 'prod.example', 'prod.example@J:jump.example']);
    assert.equal(res1.meta.usedFallback, true);
    assert.equal(res1.meta.routeKind, 'fallback_proxy_jump');
    assert.equal(res1.meta.proxyJump, 'jump.example');
    assert.equal(res1.meta.finalHost, 'prod.example');
    assert.equal(res1.meta.routeLabel, 'prod.example (via jump.example)');
    assert.equal(res1.meta.attempts, 3);
    assert.equal(res1.meta.retries, 2);
    assert.deepEqual(sleeps, [50]);

    // Subsequent call immediately prefers the working fallback route & reuses its ControlMaster socket.
    const res2 = session.exec(['bash', '-s'], { input: 'echo 2' });
    assert.equal(res2.meta.attempts, 1);
    assert.equal(res2.meta.reusedMaster, true);
    assert.equal(res2.meta.usedFallback, true);
    assert.deepEqual(seenRoutes, ['prod.example', 'prod.example', 'prod.example@J:jump.example', 'prod.example@J:jump.example']);
  } finally {
    session.close();
  }

  assert.ok(controlDir && !fs.existsSync(controlDir));
});

test('runSshCommand exhausts primary + fallback host, throws diagnostic error, and cleans up ControlMaster dir', () => {
  const controlDirs = [];
  const calls = [];
  assert.throws(
    () =>
      runSshCommand(
        {
          host: 'prod.example',
          sshFallbackHost: 'prod-backup.example',
          maxRetries: 1,
          backoffMs: 10,
          jitterMs: 0,
          sleepFn: () => {},
          execFileSyncFn: (_bin, argv) => {
            if (argv[0] === '-O' && argv[1] === 'exit') return '';
            const cpArg = argv.find((a) => a.startsWith('ControlPath='));
            if (cpArg) controlDirs.push(path.dirname(cpArg.slice('ControlPath='.length)));
            calls.push(argv[argv.indexOf('--') + 1]);
            throw makeErr('timeout', { status: 255, stderr: 'Connection timed out' });
          },
        },
        ['bash', '-s'],
        { input: 'true' },
      ),
    (err) => {
      assert.match(err.message, /Connection timed out/);
      assert.match(err.message, /4 attempts across prod\.example -> prod-backup\.example/);
      assert.equal(err.transient, true);
      assert.equal(err.sshMeta.attempts, 4);
      assert.deepEqual(err.sshMeta.routesTried, ['prod.example', 'prod-backup.example']);
      return true;
    },
  );
  assert.deepEqual(calls, ['prod.example', 'prod.example', 'prod-backup.example', 'prod-backup.example']);
  assert.ok(controlDirs.length > 0);
  for (const dir of controlDirs) {
    assert.equal(fs.existsSync(dir), false, `temp control dir ${dir} must be removed after exhaustion`);
  }
});

test('validateProxyJump & resolveSshConfig reject option/shell injection payloads', () => {
  assert.equal(validateProxyJump(''), '');
  assert.equal(validateProxyJump('jump.example'), 'jump.example');
  assert.equal(validateProxyJump('ops@jump1.example,jump2.example'), 'ops@jump1.example,jump2.example');
  assert.throws(() => validateProxyJump('-oProxyCommand=id'), /Invalid SSH host/);
  assert.throws(() => validateProxyJump('jump.example; id'), /Invalid SSH ProxyJump/);
  assert.throws(() => validateProxyJump('a,b,c,d,e'), /Invalid SSH ProxyJump/);
  assert.throws(
    () => resolveSshConfig({ host: 'prod.example', sshFallbackHost: '-oProxyCommand=id' }),
    /Invalid SSH host/,
  );
  assert.equal(computeBackoffDelayMs(3, { backoffMs: 100, backoffMaxMs: 250, jitterMs: 0 }), 250);
});

test('end-to-end collect-inbox.mjs + summarize-spool.mjs: retry recovery, fallback metadata, and cursor freeze on exhaustion', () => {
  const tmpDir = makeTempDir('snjlw-ssh-e2e-');
  try {
    const binDir = path.join(tmpDir, 'bin');
    const stateFile = path.join(tmpDir, 'ssh-state.json');
    const cursorPath = path.join(tmpDir, 'cursor.json');
    fs.mkdirSync(binDir, { recursive: true });

    const initialCursor = {
      lastQqTime: '2026-12-22 10:40:11',
      seenQqMessageIds: ['111'],
      lastFeedbackId: 112,
      lastErrorId: 288983,
      updatedAt: '2026-12-22T05:31:49.637Z',
    };
    fs.writeFileSync(cursorPath, JSON.stringify(initialCursor, null, 2) + '\n', 'utf8');

    // Mock ssh supports scripted failure modes via MOCK_SSH_MODE and tracks calls + ControlMaster exit + ControlDir.
    const mockSshPath = path.join(binDir, 'ssh');
    fs.writeFileSync(
      mockSshPath,
      `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const statePath = process.env.MOCK_SSH_STATE;
const mode = process.env.MOCK_SSH_MODE || 'ok';
const argv = process.argv.slice(2);
const state = fs.existsSync(statePath)
  ? JSON.parse(fs.readFileSync(statePath, 'utf8'))
  : { calls: [], exits: [], controlDirs: [] };

const cpArg = argv.find((a) => a.startsWith('ControlPath='));
const sockPath = cpArg ? cpArg.slice('ControlPath='.length) : '';
if (sockPath) {
  const dir = path.dirname(sockPath);
  if (!state.controlDirs.includes(dir)) state.controlDirs.push(dir);
}

if (argv[0] === '-O' && argv[1] === 'exit') {
  state.exits.push(argv);
  fs.writeFileSync(statePath, JSON.stringify(state), 'utf8');
  process.exit(0);
}

const stdin = fs.readFileSync(0, 'utf8');
const jIdx = argv.indexOf('-J');
const jump = jIdx !== -1 ? argv[jIdx + 1] : '';
const host = argv[argv.indexOf('--') + 1] || '';
const callNum = state.calls.length + 1;
state.calls.push({ callNum, host, jump, hadSock: Boolean(sockPath && fs.existsSync(sockPath)) });
fs.writeFileSync(statePath, JSON.stringify(state), 'utf8');

if (mode === 'always_transient') {
  process.stderr.write('kex_exchange_identification: Connection closed by 198.51.100.10 port 22\\n');
  process.exit(255);
}
if (mode === 'fail_once_then_ok' && callNum === 1) {
  process.stderr.write('kex_exchange_identification: Connection closed by remote host\\n');
  process.exit(255);
}
if (mode === 'need_jump' && !jump) {
  process.stderr.write('Connection closed by 198.51.100.10 port 22\\n');
  process.exit(255);
}
if (mode === 'fail_spool_only' && !stdin.includes('__SNJLW_DB_JS_B64__')) {
  process.stderr.write('kex_exchange_identification: Connection closed by 198.51.100.10 port 22\\n');
  process.exit(255);
}

if (sockPath && !fs.existsSync(sockPath)) {
  fs.writeFileSync(sockPath, 'mock-cm-socket', 'utf8');
}

if (stdin.includes('__SNJLW_DB_JS_B64__')) {
  process.stdout.write(JSON.stringify({
    maxFeedbackId: 113,
    maxErrorId: 288983,
    pulse: { totalEvents: 10, events24h: 2, uniqueSessions: 1, registeredUsers: 451 },
    feedback: [{ id: 113, created_at: '2026-12-22T06:30:50Z', category: 'suggestion', quwan_id: '100001', nickname: '测试玩家', map_id: null, tutorial_step: null, message: '测试建议', attachments: [], status: 'open', closed_at: null, resolution_note: null }],
    errors: [],
  }));
} else {
  process.stdout.write(JSON.stringify({
    meta: { filesRead: 1, ndjsonFiles: 1, gzFiles: 0, windowHours: 168, corruptFiles: [], badLines: 0, outOfWindowEvents: 0 },
    pulse: {
      window: { totalEvents: 5, clientEvents: 4, serverEvents: 1, uniqueSessions: 1, errorEvents: 0, errorSessionRatePct: 0 },
      last24h: { totalEvents: 5, clientEvents: 4, serverEvents: 1, uniqueSessions: 1, mobileSessions: 0, errorEvents: 0, errorSessionRatePct: 0 },
      last7d: { totalEvents: 5, clientEvents: 4, serverEvents: 1, uniqueSessions: 1, errorEvents: 0, errorSessionRatePct: 0 },
    },
    errors: { total: 0, uniqueFingerprints: 0, ranking: [] },
    signals: {},
  }));
}
`,
      { mode: 0o755 },
    );

    const baseEnv = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH || ''}`,
      MOCK_SSH_STATE: stateFile,
      SNJLW_DB_SSH_HOST: 'prod.example',
      SNJLW_SSH_MAX_RETRIES: '2',
      SNJLW_SSH_BACKOFF_MS: '5',
      SNJLW_SSH_JITTER_MS: '0',
    };

    // Scenario A: Exhausted transient failure MUST exit 2, NOT advance cursor even with --commit-cursor, and clean up temp ControlDir.
    fs.rmSync(stateFile, { force: true });
    let exhaustedExit = 0;
    let exhaustedStdout = '';
    try {
      execFileSync(
        process.execPath,
        [collectScript, '--skip-qq', '--commit-cursor', '--cursor', cursorPath, '--json'],
        {
          env: { ...baseEnv, MOCK_SSH_MODE: 'always_transient' },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    } catch (err) {
      exhaustedExit = err.status;
      exhaustedStdout = String(err.stdout || '');
    }
    assert.equal(exhaustedExit, 2, 'collect-inbox must exit 2 when all enabled sources fail');
    const exhaustedJson = JSON.parse(exhaustedStdout);
    assert.equal(exhaustedJson.cursorCommitted, false, 'cursor MUST NOT commit when SSH retries are exhausted');
    assert.equal(exhaustedJson.spoolFailed, true);
    assert.equal(exhaustedJson.counts.errorsNew, null, 'must never report 0 errors on SSH exhaustion');
    assert.ok(exhaustedJson.sourceErrors.some((e) => e.source === 'sqlite_db'));
    assert.ok(exhaustedJson.sourceErrors.some((e) => e.source === 'obs_spool'));
    assert.deepEqual(JSON.parse(fs.readFileSync(cursorPath, 'utf8')), initialCursor, 'cursor file must remain completely untouched');
    const exhaustedState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    for (const dir of exhaustedState.controlDirs) {
      assert.equal(fs.existsSync(dir), false, 'ControlMaster dir must be cleaned up on exhaustion');
    }

    // Scenario B: Transient failure on attempt 1 recovers on retry, second SSH call (obs-spool) reuses ControlMaster socket.
    fs.rmSync(stateFile, { force: true });
    const recoveredOut = execFileSync(
      process.execPath,
      [collectScript, '--skip-qq', '--cursor', cursorPath, '--json'],
      {
        env: { ...baseEnv, MOCK_SSH_MODE: 'fail_once_then_ok' },
        encoding: 'utf8',
      },
    );
    const recoveredJson = JSON.parse(recoveredOut);
    assert.equal(recoveredJson.sourceErrors.length, 0);
    assert.equal(recoveredJson.counts.feedbackNew, 1);
    assert.equal(recoveredJson.ssh.calls, 2);
    assert.equal(recoveredJson.ssh.totalRetries, 1);
    assert.equal(recoveredJson.ssh.reusedCalls, 1, 'obs-spool call must reuse ControlMaster established by DB call');
    assert.equal(recoveredJson.ssh.usedFallback, false);
    const recoveredState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(recoveredState.calls.length, 3); // 1 fail + 1 DB ok + 1 spool reused
    assert.equal(recoveredState.calls[2].hadSock, true);
    assert.equal(recoveredState.exits.length, 1, 'ssh -O exit must be called on clean exit');
    for (const dir of recoveredState.controlDirs) {
      assert.equal(fs.existsSync(dir), false, 'ControlMaster dir must be cleaned up after success');
    }

    // Scenario A2: Partial failure (DB succeeds, obs-spool exhausts retries) MUST ALSO freeze cursor even with --commit-cursor.
    fs.rmSync(stateFile, { force: true });
    const partialOut = execFileSync(
      process.execPath,
      [collectScript, '--skip-qq', '--commit-cursor', '--cursor', cursorPath, '--json'],
      {
        env: { ...baseEnv, MOCK_SSH_MODE: 'fail_spool_only', SNJLW_SSH_MAX_RETRIES: '1' },
        encoding: 'utf8',
      },
    );
    const partialJson = JSON.parse(partialOut);
    assert.equal(partialJson.spoolFailed, true);
    assert.equal(partialJson.cursorCommitted, false, 'cursor MUST stay frozen on partial source failure');
    assert.deepEqual(JSON.parse(fs.readFileSync(cursorPath, 'utf8')), initialCursor);

    // Scenario C: Standalone summarize-spool.mjs falls back to SNJLW_SSH_PROXY_JUMP when direct primary is exhausted.
    fs.rmSync(stateFile, { force: true });
    const jumpOut = execFileSync(
      process.execPath,
      [summarizeScript, '--ssh-host', 'prod.example', '--hours', '24', '--json'],
      {
        env: {
          ...baseEnv,
          MOCK_SSH_MODE: 'need_jump',
          SNJLW_SSH_MAX_RETRIES: '1',
          SNJLW_SSH_PROXY_JUMP: 'jump.example',
        },
        encoding: 'utf8',
      },
    );
    const jumpJson = JSON.parse(jumpOut);
    assert.equal(jumpJson.meta.remoteHost, 'prod.example');
    assert.equal(jumpJson.meta.ssh.usedFallback, true);
    assert.equal(jumpJson.meta.ssh.routeKind, 'fallback_proxy_jump');
    assert.equal(jumpJson.meta.ssh.proxyJump, 'jump.example');
    assert.equal(jumpJson.meta.ssh.retries, 2);
    const jumpState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(jumpState.exits.length, 1);
    for (const dir of jumpState.controlDirs) {
      assert.equal(fs.existsSync(dir), false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
