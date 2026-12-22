#!/usr/bin/env node
/**
 * Read-only offline aggregator for 《少年精灵王》 `obs-spool` NDJSON / NDJSON.GZ logs.
 *
 * Reuses the same passwordless SSH / local config conventions as `scripts/loop/collect-inbox.mjs`,
 * and also supports local directory mode (`--dir` or `SNJLW_SPOOL_DIR`) for offline analysis & tests.
 *
 * Usage:
 *   node scripts/loop/summarize-spool.mjs                        # Remote obs-spool Markdown digest (7d)
 *   node scripts/loop/summarize-spool.mjs --hours 24             # Last 24h window
 *   node scripts/loop/summarize-spool.mjs --days 7 --json        # Structured JSON output
 *   node scripts/loop/summarize-spool.mjs --dir /path/to/spool   # Local directory mode
 *   node scripts/loop/summarize-spool.mjs --out report.md        # Write report to file
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSpoolSummaryMarkdown, summarizeSpoolDirectory } from './spool-core.mjs';
import { runSshCommand, validateProxyJump, validateSshHost } from './ssh-resilience.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const spoolCorePath = path.join(__dirname, 'spool-core.mjs');

function resolveCommonRoot() {
  try {
    const common = execFileSync('git', ['-C', repoRoot, 'rev-parse', '--git-common-dir'], {
      encoding: 'utf8',
      timeout: 5000,
    }).trim();
    return path.resolve(repoRoot, common, '..');
  } catch {
    return repoRoot;
  }
}

export function readLoopLocalConfig() {
  const commonRoot = resolveCommonRoot();
  for (const base of [repoRoot, commonRoot]) {
    const cfgPath = path.join(base, 'local/config/loop.json');
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (err) {
      console.error(`Warning: ignoring invalid ${cfgPath}: ${err.message}`);
    }
  }
  return {};
}

const REMOTE_PATH_RE = /^\/[A-Za-z0-9._/@+-]+$/;
const CONTAINER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export { validateProxyJump, validateSshHost };

export function validateRemotePath(rawPath, label = 'remote path') {
  const p = String(rawPath ?? '');
  if (!p || p.length > 1024 || /[\x00-\x1f\x7f]/.test(p) || !REMOTE_PATH_RE.test(p)) {
    throw new Error(`Invalid ${label} rejected: ${JSON.stringify(p)}`);
  }
  return p;
}

export function validateContainerName(rawName) {
  const name = String(rawName ?? '').trim();
  if (!name || name === '__AUTO__') return '__AUTO__';
  if (name.length > 128 || !CONTAINER_NAME_RE.test(name)) {
    throw new Error(`Invalid container name rejected: ${JSON.stringify(name)}`);
  }
  return name;
}

/**
 * Fetch and aggregate `obs-spool` summary strictly read-only.
 * - If `opts.spoolDir` is provided, reads locally without SSH.
 * - Otherwise SSHes to `opts.dbSshHost`, executes the exact same `spool-core.mjs`
 *   logic inside the container (or host fallback if container is absent) and parses stdout JSON.
 */
export function collectSpoolSummary(opts = {}) {
  const aggOpts = {
    ...(Number.isFinite(opts.hours) && opts.hours > 0 ? { hours: opts.hours } : {}),
    days: Number.isFinite(opts.days) && opts.days > 0 ? opts.days : 7,
    errorLimit: Number.isInteger(opts.errorLimit) && opts.errorLimit > 0 ? opts.errorLimit : 30,
    ...(Number.isFinite(opts.nowMs) ? { nowMs: opts.nowMs } : {}),
  };

  if (opts.spoolDir) {
    return summarizeSpoolDirectory(opts.spoolDir, aggOpts);
  }

  const rawSshHost = opts.dbSshHost || '';
  if (!rawSshHost) {
    throw new Error(
      'obs-spool remote SSH host not configured (set SNJLW_SPOOL_DIR, --dir, or local/config/loop.json -> dbSshHost)',
    );
  }
  const sshHost = validateSshHost(rawSshHost);

  const remoteHostDb = validateRemotePath(
    opts.remoteHostDb || '/srv/data/snjlw/snjlw.sqlite',
    'remoteHostDb',
  );
  const containerDb = validateRemotePath(
    opts.containerDb || '/data/snjlw.sqlite',
    'containerDb',
  );
  const remoteSpoolDir = validateRemotePath(
    opts.remoteSpoolDir || `${path.posix.dirname(remoteHostDb)}/obs-spool`,
    'remoteSpoolDir',
  );
  const containerSpoolDir = validateRemotePath(
    opts.containerSpoolDir || `${path.posix.dirname(containerDb)}/obs-spool`,
    'containerSpoolDir',
  );
  const containerOverride = validateContainerName(opts.containerOverride || '__AUTO__');

  const runnerConfigB64 = Buffer.from(
    JSON.stringify({
      containerSpoolDir,
      remoteSpoolDir,
      hours: Number(aggOpts.hours || 0),
      days: Number(aggOpts.days || 7),
      errorLimit: Number(aggOpts.errorLimit || 30),
    }),
    'utf8',
  ).toString('base64');

  const coreSrc = fs.readFileSync(spoolCorePath, 'utf8');
  const runnerSrc = `${coreSrc}

const __args = process.argv[1] === '-' ? process.argv.slice(2) : process.argv.slice(1);
const __mode = __args[0] === 'host' ? 'host' : 'container';
const __cfg = JSON.parse(Buffer.from('${runnerConfigB64}', 'base64').toString('utf8'));
const __dir = __mode === 'host' ? __cfg.remoteSpoolDir : __cfg.containerSpoolDir;
const __summary = summarizeSpoolDirectory(__dir, {
  ...(__cfg.hours > 0 ? { hours: __cfg.hours } : {}),
  days: __cfg.days > 0 ? __cfg.days : 7,
  errorLimit: __cfg.errorLimit > 0 ? __cfg.errorLimit : 30,
});
process.stdout.write(JSON.stringify(__summary));
`;

  const jsB64 = Buffer.from(runnerSrc, 'utf8').toString('base64');
  const remoteDirB64 = Buffer.from(remoteSpoolDir, 'utf8').toString('base64');
  const containerOverrideB64 = Buffer.from(containerOverride, 'utf8').toString('base64');
  const remoteScript = `
set -euo pipefail
REMOTE_SPOOL_DIR="$(base64 -d <<'__SNJLW_REMOTE_DIR_B64__'
${remoteDirB64}
__SNJLW_REMOTE_DIR_B64__
)"
CONTAINER_OVERRIDE="$(base64 -d <<'__SNJLW_CONTAINER_B64__'
${containerOverrideB64}
__SNJLW_CONTAINER_B64__
)"
JS_CODE="$(base64 -d <<'__SNJLW_SPOOL_B64__'
${jsB64}
__SNJLW_SPOOL_B64__
)"
if [[ -n "$CONTAINER_OVERRIDE" && "$CONTAINER_OVERRIDE" != "__AUTO__" ]]; then
  if [[ ! "$CONTAINER_OVERRIDE" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
    echo "Error: invalid container name" >&2
    exit 1
  fi
fi
DATA_DIR="$(dirname -- "$REMOTE_SPOOL_DIR")"
CONTAINER="$CONTAINER_OVERRIDE"
if [[ -z "$CONTAINER" || "$CONTAINER" == "__AUTO__" ]]; then
  CONTAINER=""
  for cid in $(docker ps -q 2>/dev/null || true); do
    if docker inspect --format '{{range .Mounts}}{{.Source}} {{end}}' "$cid" 2>/dev/null | grep -Fq -- "$DATA_DIR"; then
      CONTAINER="$(docker inspect --format '{{.Name}}' "$cid" | sed 's|^/||')"
      break
    fi
  done
fi
if [[ -z "$CONTAINER" ]]; then
  CONTAINER="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -iE 'snjlw|shaonian|jingling' | head -n 1 || true)"
fi
if [[ -n "$CONTAINER" ]]; then
  if [[ ! "$CONTAINER" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
    echo "Error: invalid container name" >&2
    exit 1
  fi
  docker exec -i "$CONTAINER" node --no-warnings --input-type=module - container <<<"$JS_CODE"
elif command -v node >/dev/null 2>&1 && [[ -d "$REMOTE_SPOOL_DIR" ]]; then
  node --no-warnings --input-type=module - host <<<"$JS_CODE"
else
  echo "Error: snjlw container not found and host node/spool unavailable at $REMOTE_SPOOL_DIR on $(hostname)" >&2
  exit 1
fi
`;

  let execRes;
  const execOpts = {
    input: remoteScript,
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 16 * 1024 * 1024,
  };
  try {
    if (opts.sshSession) {
      execRes = opts.sshSession.exec(['bash', '-s'], execOpts);
    } else {
      execRes = runSshCommand(
        {
          host: sshHost,
          sshFallbackHost: opts.sshFallbackHost,
          sshProxyJump: opts.sshProxyJump,
          maxRetries: opts.sshMaxRetries,
          backoffMs: opts.sshBackoffMs,
          backoffMaxMs: opts.sshBackoffMaxMs,
          jitterMs: opts.sshJitterMs,
          connectTimeoutSec: opts.sshConnectTimeoutSec,
          controlPersistSec: opts.sshControlPersistSec,
          controlMaster: opts.sshControlMaster,
          localCfg: opts.localCfg || {},
        },
        ['bash', '-s'],
        execOpts,
      );
    }
  } catch (err) {
    const stderr = String(err?.stderr || '').trim();
    const outErr = new Error(err?.message || stderr || String(err));
    if (err?.sshMeta) outErr.sshMeta = err.sshMeta;
    throw outErr;
  }
  const parsed = JSON.parse(execRes.stdout);
  if (parsed?.meta) {
    parsed.meta.remoteHost = execRes.meta.finalHost;
    parsed.meta.remoteSpoolDir = remoteSpoolDir;
    parsed.meta.ssh = {
      primaryHost: execRes.meta.primaryHost,
      finalHost: execRes.meta.finalHost,
      proxyJump: execRes.meta.proxyJump,
      routeKind: execRes.meta.routeKind,
      routeLabel: execRes.meta.routeLabel,
      usedFallback: execRes.meta.usedFallback,
      attempts: execRes.meta.attempts,
      retries: execRes.meta.retries,
      controlMaster: execRes.meta.controlMaster,
      reusedMaster: execRes.meta.reusedMaster,
    };
  }
  return parsed;
}

export { renderSpoolSummaryMarkdown, summarizeSpoolDirectory };

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const localCfg = readLoopLocalConfig();
  const opts = {
    spoolDir: process.env.SNJLW_SPOOL_DIR || '',
    dbSshHost:
      process.env.SNJLW_DB_SSH_HOST ||
      process.env.SNJLW_SSH_HOST ||
      localCfg.dbSshHost ||
      localCfg.sshHost ||
      '',
    remoteHostDb: process.env.SNJLW_REMOTE_HOST_DB || localCfg.remoteHostDb || '/srv/data/snjlw/snjlw.sqlite',
    containerDb: process.env.SNJLW_CONTAINER_DB || localCfg.containerDb || '/data/snjlw.sqlite',
    remoteSpoolDir: process.env.SNJLW_REMOTE_SPOOL_DIR || localCfg.remoteSpoolDir || '',
    containerSpoolDir: process.env.SNJLW_CONTAINER_SPOOL_DIR || localCfg.containerSpoolDir || '',
    containerOverride: process.env.SNJLW_CONTAINER || localCfg.container || '',
    sshFallbackHost: undefined,
    sshProxyJump: undefined,
    sshMaxRetries: undefined,
    localCfg,
    hours: 0,
    days: Number(process.env.DAYS || localCfg.days || 7),
    errorLimit: Number(process.env.ERROR_LIMIT || localCfg.errorLimit || 30),
    asJson: false,
    quiet: false,
    outFile: '',
  };

  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
      const match = src.match(/\/\*\*([\s\S]*?)\*\//);
      if (match) {
        console.log(
          match[1]
            .split('\n')
            .map((l) => l.replace(/^\s*\* ?/, ''))
            .join('\n')
            .trim(),
        );
      }
      process.exit(0);
    } else if (a === '--dir') {
      opts.spoolDir = path.resolve(argv[++i] || '');
    } else if (a === '--ssh-host') {
      opts.dbSshHost = String(argv[++i] || '');
    } else if (a === '--ssh-fallback-host') {
      opts.sshFallbackHost = String(argv[++i] || '');
    } else if (a === '--ssh-proxy-jump') {
      opts.sshProxyJump = String(argv[++i] || '');
    } else if (a === '--ssh-retries') {
      opts.sshMaxRetries = Number(argv[++i]);
    } else if (a === '--remote-dir') {
      opts.remoteSpoolDir = String(argv[++i] || '');
    } else if (a === '--container-dir') {
      opts.containerSpoolDir = String(argv[++i] || '');
    } else if (a === '--container') {
      opts.containerOverride = String(argv[++i] || '');
    } else if (a === '--hours') {
      opts.hours = Number(argv[++i]);
    } else if (a === '--days') {
      opts.days = Number(argv[++i]);
    } else if (a === '--error-limit') {
      opts.errorLimit = Number(argv[++i]);
    } else if (a === '--json') {
      opts.asJson = true;
    } else if (a === '--quiet') {
      opts.quiet = true;
    } else if (a === '--out') {
      opts.outFile = path.resolve(argv[++i] || '');
    } else {
      console.error(`Unknown option: ${a} (try --help)`);
      process.exit(1);
    }
  }

  if (opts.hours !== 0 && (!Number.isFinite(opts.hours) || opts.hours <= 0)) {
    console.error(`Error: --hours must be a positive number (got ${opts.hours})`);
    process.exit(1);
  }
  if (!Number.isFinite(opts.days) || opts.days <= 0) {
    console.error(`Error: --days must be a positive number (got ${opts.days})`);
    process.exit(1);
  }
  if (!Number.isInteger(opts.errorLimit) || opts.errorLimit <= 0) {
    console.error(`Error: --error-limit must be a positive integer (got ${opts.errorLimit})`);
    process.exit(1);
  }

  try {
    const summary = collectSpoolSummary(opts);
    const output = opts.asJson
      ? JSON.stringify(summary, null, 2) + '\n'
      : renderSpoolSummaryMarkdown(summary, '#');
    if (opts.outFile) {
      fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
      fs.writeFileSync(opts.outFile, output, 'utf8');
    }
    if (!opts.quiet) {
      process.stdout.write(output);
    }
  } catch (err) {
    console.error(`Error: ${err?.message || err}`);
    process.exit(2);
  }
}
