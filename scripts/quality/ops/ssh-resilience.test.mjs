import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import {
  chooseControlBaseDir,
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

test('chooseControlBaseDir enforces <=55 UTF-8 byte cap (accounting for OpenSSH +17B listener suffix) and rejects unix_listener too long as non-transient', () => {
  // 48-byte macOS-style DARWIN_USER_TEMP_DIR stays intact
  const macDir = '/var/folders/ab/0123456789abcdef0123456789abcd/T';
  assert.equal(Buffer.byteLength(macDir, 'utf8'), 48);
  assert.equal(chooseControlBaseDir(macDir), macDir);

  // 72-byte ASCII dir (would overflow 104B with /sn-XXXXXX/r0.sock + .<16chars>) falls back to /tmp
  const ascii72 = '/tmp/' + 'a'.repeat(67);
  assert.equal(Buffer.byteLength(ascii72, 'utf8'), 72);
  assert.equal(chooseControlBaseDir(ascii72), '/tmp');

  // Multi-byte UTF-8 dir with .length < 55 but UTF-8 bytes > 55 falls back to /tmp
  const utf8Long = '/tmp/' + '测'.repeat(18); // length=23, bytes=5+54=59 > 55
  assert.equal(utf8Long.length, 23);
  assert.equal(Buffer.byteLength(utf8Long, 'utf8'), 59);
  assert.equal(chooseControlBaseDir(utf8Long), '/tmp');

  // OpenSSH "too long for Unix domain socket" is non-transient and fails immediately with 0 retries
  const errMsg = 'unix_listener: path "/tmp/long/sn-123456/r0.sock.dbBrhnEQ1evXoTTW" too long for Unix domain socket';
  assert.equal(isTransientSshError(makeErr('ssh failed', { status: 255, stderr: errMsg })), false);

  const calls = [];
  const sleeps = [];
  assert.throws(
    () =>
      runSshCommand(
        {
          host: 'prod.example',
          maxRetries: 3,
          backoffMs: 100,
          jitterMs: 0,
          sleepFn: (ms) => sleeps.push(ms),
          execFileSyncFn: (_bin, argv) => {
            calls.push(argv);
            throw makeErr('ssh failed', { status: 255, stderr: errMsg });
          },
        },
        ['bash', '-s'],
        { input: 'true' },
      ),
    /too long for Unix domain socket/i,
  );
  assert.equal(calls.length, 1, 'unix_listener path too long must not retry');
  assert.equal(sleeps.length, 0);

  // Real TMPDIR=72 bytes via child process creates controlDir under /tmp/sn-* (well below 104B limit)
  const tmp72 = makeTempDir('snjlw-');
  const nested72 = path.join(tmp72, 'x'.repeat(Math.max(1, 72 - tmp72.length - 1)));
  fs.mkdirSync(nested72, { recursive: true });
  try {
    const modUrl = new URL('../../loop/ssh-resilience.mjs', import.meta.url).href;
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { createSshSession } from ${JSON.stringify(modUrl)};
         const s = createSshSession({ host: 'prod.example', execFileSyncFn: () => 'ok' });
         try { s.exec(['true']); console.log(s.getControlDir()); } finally { s.close(); }`,
      ],
      { env: { ...process.env, TMPDIR: nested72 }, encoding: 'utf8' },
    ).trim();
    assert.ok(out.startsWith('/tmp/sn-'), `expected fallback to /tmp/sn-*, got ${out}`);
    assert.ok(Buffer.byteLength(path.join(out, 'r0.sock'), 'utf8') + 17 + 1 <= 104);
    assert.equal(fs.existsSync(out), false);
  } finally {
    fs.rmSync(tmp72, { recursive: true, force: true });
  }
});

test('SIGINT and SIGTERM invoke ssh -O exit and remove ControlMaster temp dir; normal close removes all listeners', async () => {
  const beforeExit = process.listenerCount('exit');
  const beforeSigint = process.listenerCount('SIGINT');
  const beforeSigterm = process.listenerCount('SIGTERM');

  const localSession = createSshSession({
    host: 'prod.example',
    execFileSyncFn: () => 'ok',
  });
  localSession.exec(['true']);
  assert.equal(process.listenerCount('SIGINT'), beforeSigint + 1);
  assert.equal(process.listenerCount('SIGTERM'), beforeSigterm + 1);
  localSession.close();
  assert.equal(process.listenerCount('exit'), beforeExit);
  assert.equal(process.listenerCount('SIGINT'), beforeSigint);
  assert.equal(process.listenerCount('SIGTERM'), beforeSigterm);

  const modUrl = new URL('../../loop/ssh-resilience.mjs', import.meta.url).href;
  for (const sig of ['SIGTERM', 'SIGINT']) {
    const tmpDir = makeTempDir(`snjlw-sig-${sig.toLowerCase()}-`);
    try {
      const binDir = path.join(tmpDir, 'bin');
      const exitLog = path.join(tmpDir, 'exit-calls.json');
      fs.mkdirSync(binDir, { recursive: true });
      const mockSsh = path.join(binDir, 'ssh');
      fs.writeFileSync(
        mockSsh,
        `#!${process.execPath}
const fs = require('node:fs');
const argv = process.argv.slice(2);
const cpArg = argv.find((a) => a.startsWith('ControlPath='));
const sockPath = cpArg ? cpArg.slice('ControlPath='.length) : '';
if (argv[0] === '-O' && argv[1] === 'exit') {
  const arr = fs.existsSync(process.env.EXIT_LOG) ? JSON.parse(fs.readFileSync(process.env.EXIT_LOG, 'utf8')) : [];
  arr.push(argv);
  fs.writeFileSync(process.env.EXIT_LOG, JSON.stringify(arr), 'utf8');
  process.exit(0);
}
if (sockPath && !fs.existsSync(sockPath)) {
  fs.writeFileSync(sockPath, 'mock-master-socket', 'utf8');
}
process.stdout.write('ok');
`,
        { mode: 0o755 },
      );

      const childCode = `
import { createSshSession } from ${JSON.stringify(modUrl)};
const s = createSshSession({ host: 'prod.example' });
s.exec(['true']);
process.stdout.write('READY:' + s.getControlDir() + '\\n');
setInterval(() => {}, 1000);
`;
      const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
        env: { ...process.env, PATH: `${binDir}:${process.env.PATH || ''}`, EXIT_LOG: exitLog },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const controlDir = await new Promise((resolve, reject) => {
        let buf = '';
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for child READY (${sig})`)), 5000);
        child.stdout.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const m = buf.match(/READY:([^\n]+)\n/);
          if (m) {
            clearTimeout(timer);
            resolve(m[1].trim());
          }
        });
        child.once('exit', (code, signal) => {
          clearTimeout(timer);
          reject(new Error(`Child exited early before READY: code=${code} signal=${signal}`));
        });
      });

      assert.equal(fs.existsSync(controlDir), true, `controlDir must exist before ${sig}`);
      const sockPath = path.join(controlDir, 'r0.sock');
      assert.equal(fs.existsSync(sockPath), true, `socket file must exist before ${sig}`);

      child.kill(sig);
      const result = await new Promise((resolve) => {
        child.once('exit', (code, signal) => resolve({ code, signal }));
      });

      assert.equal(result.signal, sig, `child should terminate with ${sig}`);
      assert.equal(fs.existsSync(sockPath), false, `socket must be cleaned up on ${sig}`);
      assert.equal(fs.existsSync(controlDir), false, `controlDir must be cleaned up on ${sig}`);
      assert.equal(fs.existsSync(exitLog), true, `ssh -O exit must run on ${sig}`);
      const exits = JSON.parse(fs.readFileSync(exitLog, 'utf8'));
      assert.equal(exits.length, 1);
      assert.equal(exits[0][0], '-O');
      assert.equal(exits[0][1], 'exit');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('controlMaster parses boolean/string false values cleanly, buildRsyncTransport keeps multi-hop ProxyJump, and non-255 remote exit codes never trigger spurious retry', () => {
  // 1. controlMaster flag parsing
  assert.equal(resolveSshConfig({ host: 'prod.example', controlMaster: false }).controlMaster, false);
  assert.equal(resolveSshConfig({ host: 'prod.example' }, {}, { sshControlMaster: false }).controlMaster, false);
  for (const val of ['false', '0', 'no', 'off', 'FALSE', ' Off ']) {
    assert.equal(
      resolveSshConfig({ host: 'prod.example' }, { SNJLW_SSH_CONTROL_MASTER: val }).controlMaster,
      false,
      `expected SNJLW_SSH_CONTROL_MASTER=${JSON.stringify(val)} to parse as false`,
    );
  }
  for (const val of ['true', '1', 'yes', 'on']) {
    assert.equal(
      resolveSshConfig({ host: 'prod.example' }, { SNJLW_SSH_CONTROL_MASTER: val }).controlMaster,
      true,
    );
  }
  assert.throws(
    () => resolveSshConfig({ host: 'prod.example' }, { SNJLW_SSH_CONTROL_MASTER: 'maybe' }),
    /Invalid SNJLW_SSH_CONTROL_MASTER/,
  );

  // When controlMaster=false, no ControlMaster flags are passed and no controlDir is created
  let seenArgv = null;
  const noCm = createSshSession({
    host: 'prod.example',
    controlMaster: false,
    execFileSyncFn: (_bin, argv) => {
      seenArgv = argv;
      return 'ok';
    },
  });
  try {
    noCm.exec(['true']);
    assert.equal(noCm.getControlDir(), null);
    assert.ok(seenArgv && !seenArgv.some((a) => a.startsWith('ControlMaster=') || a.startsWith('ControlPath=')));
  } finally {
    noCm.close();
  }

  // 2. Multi-hop ProxyJump preserved in buildRsyncTransport()
  const multiJump = createSshSession({
    host: 'prod.example',
    sshProxyJump: 'jump1.example,ops@jump2.example',
    maxRetries: 0,
    execFileSyncFn: (_bin, argv) => {
      if (argv[0] === '-O' && argv[1] === 'exit') return '';
      if (!argv.includes('-J')) {
        throw makeErr('primary closed', { status: 255, stderr: 'Connection closed by remote host' });
      }
      return 'ok';
    },
  });
  try {
    multiJump.exec(['true']);
    const transport = multiJump.buildRsyncTransport();
    assert.equal(transport.host, 'prod.example');
    assert.ok(
      transport.rsh.includes('-J jump1.example,ops@jump2.example'),
      `expected multi-hop -J in rsync rsh, got: ${transport.rsh}`,
    );
  } finally {
    multiJump.close();
  }

  // 3. Non-255 remote exit code with "timed out" / "connection refused" in stderr must NOT retry
  assert.equal(isTransientSshError(makeErr('remote script failed', { status: 1, stderr: 'Error: SQLite query timed out' })), false);
  assert.equal(isTransientSshError(makeErr('remote script failed', { status: 2, stderr: 'Error: connection refused to local socket' })), false);
  // Rsync transport exit codes (12/30/35/255) are retryable only when allowRsyncExitCodes=true
  assert.equal(
    isTransientSshError(makeErr('rsync failed', { status: 12, stderr: 'rsync: connection unexpectedly closed (Broken pipe)' }), {
      allowRsyncExitCodes: true,
    }),
    true,
  );
  assert.equal(
    isTransientSshError(makeErr('rsync partial', { status: 23, stderr: 'some files vanished (timed out)' }), {
      allowRsyncExitCodes: true,
    }),
    false,
  );

  const non255Calls = [];
  assert.throws(
    () =>
      runSshCommand(
        {
          host: 'prod.example',
          sshProxyJump: 'jump.example',
          maxRetries: 2,
          backoffMs: 10,
          jitterMs: 0,
          sleepFn: () => {},
          execFileSyncFn: (_bin, argv) => {
            non255Calls.push(argv);
            throw makeErr('remote failed', { status: 1, stderr: 'Error: backend request timed out' });
          },
        },
        ['bash', '-s'],
        { input: 'exit 1' },
      ),
    /backend request timed out/,
  );
  assert.equal(non255Calls.length, 1, 'non-255 remote exit code must fail immediately without retry or fallback');
});

test('collect-inbox.mjs never fakes 0 items or "无新增" when sqlite_db (with or without --skip-spool) or qq_group fails', () => {
  const tmpDir = makeTempDir('snjlw-inbox-fail-report-');
  try {
    const binDir = path.join(tmpDir, 'bin');
    const cursorPath = path.join(tmpDir, 'cursor.json');
    const localDbPath = path.join(tmpDir, 'local.sqlite');
    fs.mkdirSync(binDir, { recursive: true });

    const initialCursor = {
      lastQqTime: '2026-12-22 10:40:11',
      seenQqMessageIds: ['111'],
      lastFeedbackId: 112,
      lastErrorId: 288983,
      updatedAt: '2026-12-22T05:31:49.637Z',
    };
    fs.writeFileSync(cursorPath, JSON.stringify(initialCursor, null, 2) + '\n', 'utf8');

    const db = new DatabaseSync(localDbPath);
    db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY);
      CREATE TABLE feedback_items (
        id INTEGER PRIMARY KEY, created_at TEXT, category TEXT, quwan_id TEXT, nickname TEXT,
        map_id TEXT, tutorial_step INTEGER, message TEXT, status TEXT
      );
      CREATE TABLE telemetry_events (
        id INTEGER PRIMARY KEY, created_at TEXT, session_id TEXT, quwan_id TEXT,
        map_id TEXT, tutorial_step INTEGER, event_name TEXT, meta_json TEXT
      );
    `);
    db.close();

    // Mock ssh that always fails transiently
    fs.writeFileSync(
      path.join(binDir, 'ssh'),
      `#!${process.execPath}
process.stderr.write('kex_exchange_identification: Connection closed by 198.51.100.10 port 22\\n');
process.exit(255);
`,
      { mode: 0o755 },
    );

    const failEnv = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH || ''}`,
      SNJLW_DB_SSH_HOST: 'prod.example',
      QQ_SSH_HOST: 'qq.example',
      QQ_GROUP_ID: '123456',
      ONEBOT_BRIDGE_CONTAINER: 'mock-bridge',
      SNJLW_SSH_MAX_RETRIES: '0',
      SNJLW_SSH_BACKOFF_MS: '0',
      SNJLW_SSH_JITTER_MS: '0',
    };

    // Case 1: sqlite_db fails with --skip-qq --skip-spool (both JSON & Markdown)
    let jsonOut1 = '';
    try {
      execFileSync(process.execPath, [collectScript, '--skip-qq', '--skip-spool', '--cursor', cursorPath, '--json'], {
        env: failEnv,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      assert.equal(err.status, 2);
      jsonOut1 = String(err.stdout || '');
    }
    const parsed1 = JSON.parse(jsonOut1);
    assert.equal(parsed1.dbFailed, true);
    assert.equal(parsed1.counts.feedbackNew, null);
    assert.equal(parsed1.counts.feedbackByCategory, null);
    assert.equal(parsed1.counts.errorsNew, null);
    assert.equal(parsed1.counts.errorUniqueGroups, null);

    let mdOut1 = '';
    try {
      execFileSync(process.execPath, [collectScript, '--skip-qq', '--skip-spool', '--cursor', cursorPath], {
        env: failEnv,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      assert.equal(err.status, 2);
      mdOut1 = String(err.stdout || '');
    }
    assert.match(mdOut1, /意见信箱 \*\*采集失败（未知，严禁视作无新增）\*\*/);
    assert.match(mdOut1, /客户端报错 \*\*采集失败（未知，严禁视作无新增 \/ 0 报错）\*\*/);
    assert.match(mdOut1, /## 1\. 游戏内意见信箱（采集失败 · 未知）/);
    assert.match(mdOut1, /## 2\. 客户端报错聚类（sqlite_db 采集失败 · 未知）/);
    assert.doesNotMatch(mdOut1, /意见信箱 \*\*0\*\* 条/);
    assert.doesNotMatch(mdOut1, /客户端报错 \*\*0\*\* 条/);
    assert.doesNotMatch(mdOut1, /无新增反馈/);
    assert.doesNotMatch(mdOut1, /无新增报错/);

    // Case 2: qq_group fails while local SQLite DB succeeds (partial failure -> exit 0, qq counts null, cursor frozen!)
    const jsonOut2 = execFileSync(
      process.execPath,
      [collectScript, '--skip-spool', '--commit-cursor', '--cursor', cursorPath, '--json'],
      {
        env: { ...failEnv, SNJLW_DB_PATH: localDbPath },
        encoding: 'utf8',
      },
    );
    const parsed2 = JSON.parse(jsonOut2);
    assert.equal(parsed2.qqFailed, true);
    assert.equal(parsed2.dbFailed, false);
    assert.equal(parsed2.counts.qqNewTotal, null);
    assert.equal(parsed2.counts.qqSubstantive, null);
    assert.equal(parsed2.counts.feedbackNew, 0);
    assert.equal(parsed2.cursorCommitted, false, 'cursor must remain frozen when qq_group fails');
    assert.deepEqual(JSON.parse(fs.readFileSync(cursorPath, 'utf8')), initialCursor);

    const mdOut2 = execFileSync(
      process.execPath,
      [collectScript, '--skip-spool', '--cursor', cursorPath],
      {
        env: { ...failEnv, SNJLW_DB_PATH: localDbPath },
        encoding: 'utf8',
      },
    );
    assert.match(mdOut2, /QQ 群有效消息 \*\*采集失败（未知，严禁视作无新增）\*\*/);
    assert.match(mdOut2, /## 3\. QQ 群 123456 新增消息（采集失败 · 未知）/);
    assert.doesNotMatch(mdOut2, /无新增有效群消息/);
    assert.doesNotMatch(mdOut2, /QQ 群有效消息 \*\*0\*\* 条/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
