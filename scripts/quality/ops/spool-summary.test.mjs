import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  TELEMETRY_CODES as SPOOL_CODES,
  parseSpoolLine,
  renderSpoolSummaryMarkdown,
  summarizeSpoolDirectory,
} from '../../loop/spool-core.mjs';
import {
  collectSpoolSummary,
  validateContainerName,
  validateRemotePath,
  validateSshHost,
} from '../../loop/summarize-spool.mjs';
import { TELEMETRY_CODES as SHARED_CODES } from '../../../shared/telemetryTaxonomy.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function v2Row(ts, sid, bid, code, i1 = 0, i2 = 0, f1 = 0, ext = null, opts = {}) {
  const row = [
    ts,
    sid,
    opts.userBucket ?? `u_${sid}`,
    bid,
    opts.tier ?? 2,
    opts.mobile ?? 0,
    code,
    opts.flags ?? 0,
    i1,
    i2,
    f1,
  ];
  if (ext !== null) {
    row.push(typeof ext === 'string' ? ext : JSON.stringify(ext));
  }
  return JSON.stringify(row);
}

test('spool-core telemetry code table matches shared/telemetryTaxonomy.ts 67 codes exactly', () => {
  assert.deepEqual(SPOOL_CODES, SHARED_CODES);
  assert.equal(Object.keys(SPOOL_CODES).length, 67);
});

test('summarizeSpoolDirectory parses .ndjson + .ndjson.gz, tolerates corrupt lines/files, filters windows, and aggregates all 5 signal families', () => {
  const dir = makeTempDir('snjlw-spool-test-');
  try {
    const nowMs = Date.parse('2026-12-22T02:00:00.000Z');
    const h2 = nowMs - 2 * 3600_000; // within 24h
    const d3 = nowMs - 3 * 86400_000; // within 7d, outside 24h
    const d10 = nowMs - 10 * 86400_000; // outside 7d

    const gzLines = [
      // Out of 7d window
      v2Row(d10, 's_old', 'build-old', 113),
      // Within 7d but outside 24h
      v2Row(d3, 's_d3', 'build-v070', 115),
      v2Row(d3 + 1000, 's_d3', 'build-v070', 119, 1, 0, 0, { mapId: 'route11' }),
      v2Row(
        d3 + 2000,
        's_d3',
        'build-v070',
        600,
        1,
        4,
        1,
        { fp: 'fp_aaaaaaaaaaaaaaaa', msg: 'TypeError: cannot read hp', src: 'assets/battle.js' },
      ),
      // Legacy object row (error)
      JSON.stringify({
        t: d3 + 3000,
        ev: 'client_error',
        sid: 's_d3_b',
        bid: 'build-v061',
        map: 'shanbei',
        meta: JSON.stringify({ fingerprint: 'fp_aaaaaaaaaaaaaaaa', message: 'TypeError: cannot read hp' }),
      }),
      // Malformed lines inside gz
      '{truncated json',
      '[12345,"short_tuple"]',
    ].join('\n') + '\n';

    fs.writeFileSync(path.join(dir, 'spool-20261219-00001.ndjson.gz'), zlib.gzipSync(gzLines));

    // Active ndjson within 24h covering funnel, modals, perf, stability, server probes
    const activeLines = [
      // Funnel (101..120)
      v2Row(h2, 's_a', 'build-v070', 113, 0, 0, 0, null, { mobile: 1, tier: 0 }),
      v2Row(h2 + 500, 's_a', 'build-v070', 119, 0, 0, 0, { mapId: 'home' }, { mobile: 1, tier: 0 }),
      v2Row(h2 + 900, 's_a', 'build-v070', 104, 1, 0, 42, { mapId: 'route11', reason: 'no_catch' }, { mobile: 1 }),
      v2Row(h2 + 1200, 's_a', 'build-v070', 120, 1, 0, 0, { mapId: 'route11' }, { mobile: 1 }),
      // Modals & gameplay (300..331)
      v2Row(h2 + 1500, 's_a', 'build-v070', 320, 0, 0, 0, { modalKind: 'party' }, { mobile: 1 }),
      v2Row(h2 + 6500, 's_a', 'build-v070', 321, 0, 0, 0, { modalKind: 'party', durationMs: 5000, reason: 'close' }, { mobile: 1 }),
      v2Row(h2 + 7000, 's_b', 'build-v070', 330, 0, 0, 0, { action: 'join', mode: 'ranked' }),
      v2Row(h2 + 9000, 's_b', 'build-v070', 331, 0, 0, 0, { result: 'win', reason: 'ko', turns: 6, durationMs: 42000 }),
      // Performance (500..506)
      v2Row(h2 + 10000, 's_a', 'build-v070', 501, (4 & 255) | (24 << 8) | (18 << 16), (3 & 4095) | (180 << 12), 45, {
        p50: 33,
        p99: 66,
        maxMs: 92,
        frames: 240,
        heapMB: 48.5,
        ops: [[2, 10, 12.5, 41.2]],
      }, { mobile: 1, tier: 0 }),
      v2Row(h2 + 10100, 's_a', 'build-v070', 503, (1 & 15) | (20 << 4) | (3 << 16), 512, 40, { maxMs: 3200 }, { mobile: 1 }),
      v2Row(h2 + 10200, 's_a', 'build-v070', 505, 0, 0, 0, { fromHost: 'cdn-a.example', toHost: 'origin', assetKind: 'image', demoted: true }),
      v2Row(h2 + 10300, 's_a', 'build-v070', 506, 1 | (200 << 4), 1024, 320, { slot: 0 }),
      // Stability & errors (600..605)
      v2Row(h2 + 11000, 's_a', 'build-v070', 600, 1, 5, 1, { fp: 'fp_bbbbbbbbbbbbbbbb', msg: 'WebGL context lost', src: 'assets/pixi.js' }, { mobile: 1 }),
      v2Row(h2 + 11100, 's_a', 'build-v070', 601, 0, 0, 8, { fp: 'fp_ws_1', msg: 'white_screen' }, { mobile: 1 }),
      v2Row(h2 + 11200, 's_b', 'build-v070', 603, 2, 500, 2048, { msg: 'save_conflict' }),
      // Server probes (700..704)
      JSON.stringify({ t: h2 + 12000, ev: 'srv_http_1m', bid: 'build-v070', route: 'PATCH /api/save/0', req: 40, e4: 1, e5: 2, p50Us: 12000, p95Us: 85000, maxUs: 120000 }),
      JSON.stringify({ t: h2 + 12100, ev: 'srv_slow_sql', bid: 'build-v070', label: 'save_patch', ms: 145.5 }),
      JSON.stringify({ t: h2 + 12200, ev: 'srv_500', bid: 'build-v070', route: 'PATCH /api/save/0', fp: 'fp_srv500', msg: 'SQLITE_BUSY' }),
      'not-json-at-all',
    ].join('\n') + '\n';

    fs.writeFileSync(path.join(dir, 'active-20261222-00002.ndjson'), activeLines);
    // Corrupt gzip file must be skipped safely and recorded in meta.corruptFiles
    fs.writeFileSync(path.join(dir, 'spool-corrupt.ndjson.gz'), Buffer.from('not-a-valid-gzip-stream'));

    const summary7d = summarizeSpoolDirectory(dir, { days: 7, nowMs });
    assert.equal(summary7d.meta.filesRead, 2);
    assert.equal(summary7d.meta.ndjsonFiles, 1);
    assert.equal(summary7d.meta.gzFiles, 2);
    assert.equal(summary7d.meta.corruptFiles.length, 1);
    assert.equal(summary7d.meta.badLines, 3);
    assert.equal(summary7d.meta.outOfWindowEvents, 1);

    // 24h vs 7d pulse distinction
    assert.equal(summary7d.pulse.last24h.uniqueSessions, 2); // s_a, s_b
    assert.equal(summary7d.pulse.last24h.mobileSessions, 1);
    assert.equal(summary7d.pulse.last7d.uniqueSessions, 4); // s_a, s_b, s_d3, s_d3_b

    // Error ranking: fp_aaaaaaaaaaaaaaaa has 2 hits across 2 sessions, fp_bbbb... has 1 hit
    assert.equal(summary7d.errors.total, 3);
    assert.equal(summary7d.errors.uniqueFingerprints, 2);
    assert.equal(summary7d.errors.ranking[0].fingerprint, 'fp_aaaaaaaaaaaaaaaa');
    assert.equal(summary7d.errors.ranking[0].count, 2);
    assert.equal(summary7d.errors.ranking[0].affectedSessions, 2);
    assert.deepEqual(summary7d.errors.ranking[0].builds, ['build-v061', 'build-v070']);

    // Funnel & stalls
    assert.equal(summary7d.signals.funnel.stallsCount, 1);
    assert.equal(summary7d.signals.funnel.topMaps[0].mapId, 'route11');

    // Modals & PVP
    assert.equal(summary7d.signals.gameplayAndModals.modals[0].modalKind, 'party');
    assert.equal(summary7d.signals.gameplayAndModals.modals[0].avgDurationMs, 5000);
    assert.equal(summary7d.signals.gameplayAndModals.pvp.matchResults.win, 1);

    // Performance
    assert.equal(summary7d.signals.performance.frameProfile.samples, 1);
    assert.equal(summary7d.signals.performance.frameProfile.lowFpsSamples, 1);
    assert.equal(summary7d.signals.performance.frameProfile.avgFps, 24);
    assert.equal(summary7d.signals.performance.frameProfile.topSlowOps[0].opId, 2);
    assert.equal(summary7d.signals.performance.resourcePerf.slowAssets, 3);
    assert.equal(summary7d.signals.performance.cdn.fallbackTotal, 1);
    assert.equal(summary7d.signals.performance.saveSyncPerf.count, 1);
    assert.equal(summary7d.signals.performance.saveSyncPerf.rttP50Ms, 320);

    // Stability
    assert.equal(summary7d.signals.stability.counts.white_screen_detected.count, 1);
    assert.equal(summary7d.signals.stability.counts.save_sync_anomaly.count, 1);

    // Server probes
    assert.equal(summary7d.signals.serverProbes.httpTotalReq, 40);
    assert.equal(summary7d.signals.serverProbes.httpTotal5xx, 2);
    assert.equal(summary7d.signals.serverProbes.slowQueryTotal, 1);
    assert.equal(summary7d.signals.serverProbes.serverErrorTotal, 1);

    // --hours 6 window excludes d3 events
    const summary6h = summarizeSpoolDirectory(dir, { hours: 6, nowMs });
    assert.equal(summary6h.errors.total, 1);
    assert.equal(summary6h.errors.ranking[0].fingerprint, 'fp_bbbbbbbbbbbbbbbb');

    const md = renderSpoolSummaryMarkdown(summary7d, '#');
    assert.match(md, /obs-spool/);
    assert.match(md, /fp_aaaaaaaaaaaaaaaa/);
    assert.match(md, /party/);

    // Parse helper sanity
    assert.equal(parseSpoolLine('').ignore, true);
    assert.equal(parseSpoolLine('123').ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('collect-inbox.mjs prioritizes obs-spool, supports --skip-spool fallback, and never fakes 0 errors/activity on spool failure', () => {
  const tmpDir = makeTempDir('snjlw-inbox-spool-');
  try {
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const spoolDir = path.join(tmpDir, 'obs-spool');
    const cursorPath = path.join(tmpDir, 'cursor.json');
    fs.mkdirSync(spoolDir, { recursive: true });

    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY);
      INSERT INTO users VALUES (1), (2), (3);
      CREATE TABLE feedback_items (
        id INTEGER PRIMARY KEY, created_at TEXT, category TEXT, quwan_id TEXT, nickname TEXT,
        map_id TEXT, tutorial_step INTEGER, message TEXT, status TEXT
      );
      INSERT INTO feedback_items VALUES (1, '2026-12-22T01:00:00Z', 'bug', '10001', '小明', 'route11', 2, '测试反馈', 'open');
      INSERT INTO feedback_items VALUES (2, '2026-12-22T02:00:00Z', 'archaeology', '70000083', '十里', 'home', 6, '木目子原版立绘 https://tieba.baidu.com/p/12345', 'open');
      CREATE TABLE telemetry_events (
        id INTEGER PRIMARY KEY, created_at TEXT, session_id TEXT, quwan_id TEXT,
        map_id TEXT, tutorial_step INTEGER, event_name TEXT, meta_json TEXT
      );
    `);
    db.close();

    const nowMs = Date.now();
    fs.writeFileSync(
      path.join(spoolDir, 'active-00001.ndjson'),
      [
        v2Row(nowMs - 60_000, 'sess_live_1', 'v070', 120, 6, 0, 0, { mapId: 'home' }),
        v2Row(nowMs - 30_000, 'sess_live_1', 'v070', 600, 1, 4, 1, { fp: 'fp_live_0000000001', msg: 'Live crash' }),
      ].join('\n') + '\n',
    );

    const collectScript = path.join(repoRoot, 'scripts/loop/collect-inbox.mjs');

    // 1. Spool primary mode
    const outPrimary = execFileSync(
      process.execPath,
      [collectScript, '--skip-qq', '--spool-dir', spoolDir, '--cursor', cursorPath, '--json'],
      { env: { ...process.env, SNJLW_DB_PATH: dbPath }, encoding: 'utf8' },
    );
    const jsonPrimary = JSON.parse(outPrimary);
    assert.equal(jsonPrimary.telemetrySource, 'spool');
    assert.equal(jsonPrimary.spoolFailed, false);
    assert.equal(jsonPrimary.sourceErrors.length, 0);
    assert.equal(jsonPrimary.counts.errorsNew, 1);
    assert.equal(jsonPrimary.counts.spoolErrors, 1);
    assert.equal(jsonPrimary.counts.feedbackNew, 2);
    assert.deepEqual(jsonPrimary.counts.feedbackByCategory, { bug: 1, archaeology: 1 });
    assert.equal(jsonPrimary.feedback[1].category, 'archaeology');
    assert.equal(jsonPrimary.feedback[1].nickname, '十里');
    assert.equal(jsonPrimary.pulse.source, 'spool');
    assert.equal(jsonPrimary.pulse.registeredUsers, 3);
    assert.equal(jsonPrimary.pulse.uniqueSessions24h, 1);
    assert.equal(jsonPrimary.errorGroups[0].fingerprint, 'fp_live_0000000001');

    // 1b. Markdown digest surfaces archaeology category & label cleanly without dropping
    const outMd = execFileSync(
      process.execPath,
      [collectScript, '--skip-qq', '--skip-spool', '--cursor', cursorPath],
      { env: { ...process.env, SNJLW_DB_PATH: dbPath }, encoding: 'utf8' },
    );
    assert.ok(outMd.includes('archaeology（考古素材投稿）'));
    assert.ok(outMd.includes('70000083 (十里)'));
    assert.ok(outMd.includes('https://tieba.baidu.com/p/12345'));

    // 2. --skip-spool explicitly falls back to sqlite_fallback
    const outSkip = execFileSync(
      process.execPath,
      [collectScript, '--skip-qq', '--skip-spool', '--cursor', cursorPath, '--json'],
      { env: { ...process.env, SNJLW_DB_PATH: dbPath }, encoding: 'utf8' },
    );
    const jsonSkip = JSON.parse(outSkip);
    assert.equal(jsonSkip.telemetrySource, 'sqlite_fallback');
    assert.equal(jsonSkip.spoolFailed, false);
    assert.equal(jsonSkip.sourceErrors.length, 0);
    assert.equal(jsonSkip.pulse.source, 'sqlite_fallback');

    // 3. Broken spool path MUST record obs_spool in sourceErrors and NEVER fake 0 errors or 0 activity
    const missingSpool = path.join(tmpDir, 'does-not-exist');
    const outBroken = execFileSync(
      process.execPath,
      [collectScript, '--skip-qq', '--spool-dir', missingSpool, '--cursor', cursorPath, '--json'],
      { env: { ...process.env, SNJLW_DB_PATH: dbPath }, encoding: 'utf8' },
    );
    const jsonBroken = JSON.parse(outBroken);
    assert.equal(jsonBroken.spoolFailed, true);
    assert.equal(jsonBroken.telemetrySource, 'sqlite_fallback');
    assert.ok(jsonBroken.sourceErrors.some((e) => e.source === 'obs_spool'));
    assert.equal(jsonBroken.counts.errorsNew, null);
    assert.equal(jsonBroken.counts.spoolErrors, null);
    assert.equal(jsonBroken.pulse.events24h, null);
    assert.equal(jsonBroken.pulse.uniqueSessions, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('summarize-spool.mjs rejects SSH option / remote shell / Docker container injection and isolates remote args over stdin', () => {
  const tmpDir = makeTempDir('snjlw-spool-sec-');
  try {
    const binDir = path.join(tmpDir, 'bin');
    const captureFile = path.join(tmpDir, 'ssh-capture.json');
    fs.mkdirSync(binDir, { recursive: true });

    // Mock ssh records argv + stdin and emits minimal valid JSON summary so we can inspect exact wire arguments.
    const mockSshPath = path.join(binDir, 'ssh');
    fs.writeFileSync(
      mockSshPath,
      `#!${process.execPath}
const fs = require('node:fs');
const stdin = fs.readFileSync(0, 'utf8');
fs.writeFileSync(process.env.MOCK_SSH_CAPTURE, JSON.stringify({ argv: process.argv.slice(2), stdin }), 'utf8');
process.stdout.write(JSON.stringify({ meta: { filesRead: 0 }, pulse: {}, errors: { total: 0, ranking: [] } }));
`,
      { mode: 0o755 },
    );

    const summarizeScript = path.join(repoRoot, 'scripts/loop/summarize-spool.mjs');
    const mockEnv = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH || ''}`,
      MOCK_SSH_CAPTURE: captureFile,
    };

    // 1. Direct validator unit checks
    assert.throws(() => validateSshHost('-oProxyCommand=id'), /Invalid SSH host/);
    assert.throws(() => validateSshHost('prod; id'), /Invalid SSH host/);
    assert.throws(() => validateSshHost('root@-badhost'), /Invalid SSH host/);
    assert.equal(validateSshHost('root@prod-01.example'), 'root@prod-01.example');
    assert.throws(() => validateRemotePath('/data/obs-spool; id #', 'remoteSpoolDir'), /Invalid remoteSpoolDir/);
    assert.throws(() => validateRemotePath('relative/path', 'remoteSpoolDir'), /Invalid remoteSpoolDir/);
    assert.equal(validateRemotePath('/srv/data/snjlw/obs-spool'), '/srv/data/snjlw/obs-spool');
    assert.throws(() => validateContainerName('snjlw$(id)'), /Invalid container name/);
    assert.throws(() => validateContainerName('-u0'), /Invalid container name/);
    assert.equal(validateContainerName('snjlw_app-1.prod'), 'snjlw_app-1.prod');
    assert.equal(validateContainerName('__AUTO__'), '__AUTO__');

    // 2. CLI invocation with malicious payloads MUST fail non-zero and NEVER spawn ssh
    const badCases = [
      ['--ssh-host', '-oProxyCommand=id', '--json'],
      ['--ssh-host', 'prod.example', '--remote-dir', '/data/obs-spool; id #', '--json'],
      ['--ssh-host', 'prod.example', '--container-dir', '/data/obs-spool$(id)', '--json'],
      ['--ssh-host', 'prod.example', '--container', 'snjlw$(id)', '--json'],
      ['--ssh-host', 'prod.example', '--container', '--privileged', '--json'],
    ];
    for (const args of badCases) {
      let failed = false;
      try {
        execFileSync(process.execPath, [summarizeScript, ...args], {
          env: mockEnv,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        failed = true;
        assert.notEqual(err.status, 0);
        assert.match(String(err.stderr || ''), /Invalid (SSH host|remoteSpoolDir|containerSpoolDir|container name)/);
      }
      assert.equal(failed, true, `Expected rejection for args: ${args.join(' ')}`);
      assert.equal(fs.existsSync(captureFile), false, `mock ssh must NOT be invoked for: ${args.join(' ')}`);
    }

    // 3. Valid remote call passes explicit `--` before sshHost, zero dynamic paths/container on SSH argv,
    //    and transports parameters via single-quoted base64 heredocs with remote container allowlist validation.
    const validOut = execFileSync(
      process.execPath,
      [
        summarizeScript,
        '--ssh-host',
        'prod.example',
        '--remote-dir',
        '/srv/data/snjlw/obs-spool',
        '--container-dir',
        '/data/obs-spool',
        '--container',
        'snjlw_app-1',
        '--days',
        '7',
        '--json',
      ],
      { env: mockEnv, encoding: 'utf8' },
    );
    const parsed = JSON.parse(validOut);
    assert.equal(parsed.meta.remoteHost, 'prod.example');
    assert.equal(fs.existsSync(captureFile), true);

    const captured = JSON.parse(fs.readFileSync(captureFile, 'utf8'));
    assert.equal(captured.argv[0], '-o');
    assert.equal(captured.argv[1], 'BatchMode=yes');
    assert.equal(captured.argv[2], '-o');
    assert.equal(captured.argv[3], 'ConnectTimeout=10');
    assert.equal(captured.argv[4], '-o');
    assert.equal(captured.argv[5], 'ServerAliveInterval=10');
    assert.equal(captured.argv[6], '-o');
    assert.equal(captured.argv[7], 'ServerAliveCountMax=2');
    assert.equal(captured.argv[8], '-o');
    assert.equal(captured.argv[9], 'ControlMaster=auto');
    assert.equal(captured.argv[10], '-o');
    assert.match(captured.argv[11], /^ControlPath=.+r0\.sock$/);
    assert.equal(captured.argv[12], '-o');
    assert.equal(captured.argv[13], 'ControlPersist=30');
    assert.deepEqual(captured.argv.slice(14), ['--', 'prod.example', 'bash', '-s']);
    // Temporary ControlMaster directory must be cleaned up after summarize-spool exits.
    const controlPath = captured.argv[11].slice('ControlPath='.length);
    assert.equal(fs.existsSync(path.dirname(controlPath)), false);
    assert.ok(captured.stdin.includes("<<'__SNJLW_REMOTE_DIR_B64__'"));
    assert.ok(captured.stdin.includes("<<'__SNJLW_CONTAINER_B64__'"));
    assert.ok(captured.stdin.includes("<<'__SNJLW_SPOOL_B64__'"));
    assert.ok(captured.stdin.includes('^[A-Za-z0-9][A-Za-z0-9_.-]*$'));
    assert.ok(!captured.stdin.includes('/srv/data/snjlw/obs-spool'));
    assert.ok(!captured.stdin.includes('snjlw_app-1'));

    // 4. Direct collectSpoolSummary() also rejects malicious arguments before touching ssh
    fs.rmSync(captureFile, { force: true });
    assert.throws(
      () => collectSpoolSummary({ dbSshHost: '-oProxyCommand=id' }),
      /Invalid SSH host/,
    );
    assert.throws(
      () => collectSpoolSummary({ dbSshHost: 'prod.example', remoteSpoolDir: '/data/obs-spool; id #' }),
      /Invalid remoteSpoolDir/,
    );
    assert.throws(
      () => collectSpoolSummary({ dbSshHost: 'prod.example', containerOverride: 'snjlw$(id)' }),
      /Invalid container name/,
    );

    // 5. collect-inbox.mjs also rejects malicious SSH/DB/container env vars and never spawns ssh
    const collectScript = path.join(repoRoot, 'scripts/loop/collect-inbox.mjs');
    const inboxBadEnvs = [
      { SNJLW_DB_SSH_HOST: '-oProxyCommand=id' },
      { SNJLW_DB_SSH_HOST: 'prod.example', SNJLW_REMOTE_HOST_DB: '/srv/data/snjlw/snjlw.sqlite; id #' },
      { SNJLW_DB_SSH_HOST: 'prod.example', SNJLW_CONTAINER: 'snjlw$(id)' },
    ];
    for (const extraEnv of inboxBadEnvs) {
      fs.rmSync(captureFile, { force: true });
      let failed = false;
      try {
        execFileSync(process.execPath, [collectScript, '--skip-qq', '--skip-spool', '--json'], {
          env: { ...mockEnv, ...extraEnv },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        failed = true;
        assert.equal(err.status, 2);
      }
      assert.equal(failed, true, `Expected collect-inbox rejection for env: ${JSON.stringify(extraEnv)}`);
      assert.equal(fs.existsSync(captureFile), false, `mock ssh must NOT be invoked for collect-inbox env: ${JSON.stringify(extraEnv)}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
