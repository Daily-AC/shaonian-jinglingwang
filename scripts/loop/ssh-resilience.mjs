/**
 * Shared resilient SSH helper for 《少年精灵王》 read-only patrol / loop scripts.
 *
 * Capabilities:
 * - Strict host & ProxyJump allowlist validation (blocks SSH option/shell injection).
 * - Per-session ControlMaster multiplexing in a private temp dir (`0o700`), with
 *   deterministic `ssh -O exit` + temp-dir cleanup in `close()` and on process exit.
 * - Bounded exponential backoff + jitter retry ONLY on transient transport/handshake
 *   failures (e.g. exit 255, kex_exchange_identification, Connection closed/reset,
 *   timed out, Broken pipe). Immediately fails on non-transient auth/hostkey/script errors.
 * - Optional fallback route (`SNJLW_SSH_PROXY_JUMP` / `SNJLW_SSH_FALLBACK_HOST`) tried
 *   only after primary route retries are exhausted; default remains direct primary host.
 * - Never swallows exhausted failures: always throws with route/attempt diagnostics.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SSH_USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const SSH_HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const SAFE_TOKEN_RE = /^[A-Za-z0-9._/@:+-]+$/;

const NON_TRANSIENT_SSH_PATTERNS = [
  /permission denied/i,
  /host key verification failed/i,
  /remote host identification has changed/i,
  /too many authentication failures/i,
  /no such identity/i,
  /bad configuration option/i,
  /unknown option|illegal option|invalid option/i,
  /bad port/i,
  /authentication failed/i,
  /too long for unix domain socket/i,
];

const RSYNC_TRANSIENT_EXIT_CODES = new Set([12, 30, 35, 255]);
const MAX_CONTROL_BASE_DIR_BYTES = 55;
const CLEANUP_SIGNALS = ['SIGINT', 'SIGTERM'];

const TRANSIENT_SSH_PATTERNS = [
  /kex_exchange_identification/i,
  /ssh_exchange_identification/i,
  /connection closed by (?:remote host|[\w.:-]+ port \d+)/i,
  /connection closed by remote/i,
  /connection reset(?: by peer)?/i,
  /connection timed out|operation timed out|timed out/i,
  /broken pipe/i,
  /banner exchange/i,
  /network is unreachable|no route to host|host is down|connection refused/i,
  /temporary failure in name resolution/i,
  /client_loop:\s*send disconnect/i,
  /packet_write_wait/i,
  /mux_client_request_session|control socket.*dead|master running.*but/i,
];

export function validateSshHost(rawHost) {
  const host = String(rawHost ?? '');
  if (!host || host.length > 253) {
    throw new Error('Invalid SSH host: must be a non-empty hostname or [user@]host');
  }
  if (host.startsWith('-') || /[\x00-\x1f\x7f\s]/.test(host)) {
    throw new Error(`Invalid SSH host rejected: ${JSON.stringify(host)}`);
  }
  const atIdx = host.indexOf('@');
  if (atIdx !== -1) {
    if (host.indexOf('@', atIdx + 1) !== -1) {
      throw new Error(`Invalid SSH host rejected: ${JSON.stringify(host)}`);
    }
    const userPart = host.slice(0, atIdx);
    const hostPart = host.slice(atIdx + 1);
    if (!SSH_USER_RE.test(userPart) || !SSH_HOST_RE.test(hostPart)) {
      throw new Error(`Invalid SSH host rejected: ${JSON.stringify(host)}`);
    }
    return host;
  }
  if (!SSH_HOST_RE.test(host)) {
    throw new Error(`Invalid SSH host rejected: ${JSON.stringify(host)}`);
  }
  return host;
}

export function validateProxyJump(rawJump) {
  const trimmed = String(rawJump ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.length > 512 || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new Error(`Invalid SSH ProxyJump rejected: ${JSON.stringify(rawJump)}`);
  }
  const hops = trimmed.split(',');
  if (hops.length > 4 || hops.some((h) => !h)) {
    throw new Error(`Invalid SSH ProxyJump rejected: ${JSON.stringify(rawJump)}`);
  }
  return hops.map((hop) => validateSshHost(hop)).join(',');
}

export function extractErrorText(err) {
  const stderr =
    err?.stderr !== undefined && err?.stderr !== null
      ? Buffer.isBuffer(err.stderr)
        ? err.stderr.toString('utf8')
        : String(err.stderr)
      : '';
  const message = String(err?.message || err || '');
  return {
    stderr: stderr.trim(),
    message: message.trim(),
    combined: [stderr, message].filter(Boolean).join('\n').trim(),
  };
}

export function isTransientSshError(err, { allowRsyncExitCodes = false } = {}) {
  if (!err) return false;
  const { combined } = extractErrorText(err);

  for (const re of NON_TRANSIENT_SSH_PATTERNS) {
    if (re.test(combined)) return false;
  }

  if (err.code === 'ETIMEDOUT' || err.code === 'ECONNRESET' || err.code === 'EPIPE') {
    return true;
  }

  const status = err.status;
  const isTransportStatus =
    status === undefined ||
    status === null ||
    status === 255 ||
    (allowRsyncExitCodes && RSYNC_TRANSIENT_EXIT_CODES.has(status));

  if (!isTransportStatus) {
    return false;
  }

  for (const re of TRANSIENT_SSH_PATTERNS) {
    if (re.test(combined)) return true;
  }

  // OpenSSH reserves exit code 255 for transport/client errors; remote script failures exit 1..254.
  if (status === 255) {
    return true;
  }

  return false;
}

function parseBooleanFlag(raw, fallback, label) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (raw === 0) return false;
    if (raw === 1) return true;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  throw new Error(`Invalid ${label}: expected boolean (got ${JSON.stringify(raw)})`);
}

function parseIntInRange(raw, fallback, min, max, label) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid ${label}: expected integer in [${min}, ${max}] (got ${JSON.stringify(raw)})`);
  }
  return n;
}

function parseNonNegNumber(raw, fallback, max, label) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > max) {
    throw new Error(`Invalid ${label}: expected number in [0, ${max}] (got ${JSON.stringify(raw)})`);
  }
  return n;
}

export function computeBackoffDelayMs(
  retryIndex,
  { backoffMs = 1000, backoffMaxMs = 8000, jitterMs = 300, randomFn = Math.random } = {},
) {
  const step = Math.max(1, Math.trunc(retryIndex));
  const exp = Math.min(backoffMaxMs, backoffMs * 2 ** (step - 1));
  const jitter = jitterMs > 0 ? Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * (jitterMs + 1)) : 0;
  return Math.max(0, Math.round(exp + jitter));
}

export function sleepSyncMs(ms) {
  const waitMs = Math.trunc(Number(ms) || 0);
  if (waitMs <= 0) return;
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, waitMs);
}

export function resolveSshConfig(opts = {}, env = process.env, localCfg = {}) {
  const primaryHost = validateSshHost(opts.host ?? opts.dbSshHost ?? '');
  const rawFallbackHost = opts.sshFallbackHost ?? env.SNJLW_SSH_FALLBACK_HOST ?? localCfg.sshFallbackHost ?? '';
  const rawProxyJump = opts.sshProxyJump ?? env.SNJLW_SSH_PROXY_JUMP ?? localCfg.sshProxyJump ?? '';

  const fallbackHost = String(rawFallbackHost).trim() ? validateSshHost(String(rawFallbackHost).trim()) : '';
  const proxyJump = validateProxyJump(rawProxyJump);

  const maxRetries = parseIntInRange(
    opts.maxRetries ?? env.SNJLW_SSH_MAX_RETRIES ?? localCfg.sshMaxRetries,
    2,
    0,
    10,
    'SNJLW_SSH_MAX_RETRIES',
  );
  const backoffMs = parseNonNegNumber(
    opts.backoffMs ?? env.SNJLW_SSH_BACKOFF_MS ?? localCfg.sshBackoffMs,
    1000,
    60000,
    'SNJLW_SSH_BACKOFF_MS',
  );
  const backoffMaxMs = parseNonNegNumber(
    opts.backoffMaxMs ?? env.SNJLW_SSH_BACKOFF_MAX_MS ?? localCfg.sshBackoffMaxMs,
    Math.max(8000, backoffMs),
    120000,
    'SNJLW_SSH_BACKOFF_MAX_MS',
  );
  const jitterMs = parseNonNegNumber(
    opts.jitterMs ?? env.SNJLW_SSH_JITTER_MS ?? localCfg.sshJitterMs,
    300,
    10000,
    'SNJLW_SSH_JITTER_MS',
  );
  const connectTimeoutSec = parseIntInRange(
    opts.connectTimeoutSec ?? env.SNJLW_SSH_CONNECT_TIMEOUT ?? localCfg.sshConnectTimeoutSec,
    10,
    1,
    60,
    'SNJLW_SSH_CONNECT_TIMEOUT',
  );
  const controlPersistSec = parseIntInRange(
    opts.controlPersistSec ?? env.SNJLW_SSH_CONTROL_PERSIST ?? localCfg.sshControlPersistSec,
    30,
    0,
    600,
    'SNJLW_SSH_CONTROL_PERSIST',
  );
  const rawControlMaster = opts.controlMaster ?? env.SNJLW_SSH_CONTROL_MASTER ?? localCfg.sshControlMaster;
  const controlMaster = parseBooleanFlag(rawControlMaster, true, 'SNJLW_SSH_CONTROL_MASTER');

  const routes = [
    {
      id: 'primary',
      kind: 'primary',
      host: primaryHost,
      proxyJump: '',
      label: primaryHost,
    },
  ];
  if (proxyJump) {
    routes.push({
      id: 'fallback_proxy_jump',
      kind: 'fallback_proxy_jump',
      host: primaryHost,
      proxyJump,
      label: `${primaryHost} (via ${proxyJump})`,
    });
  }
  if (fallbackHost && fallbackHost !== primaryHost) {
    routes.push({
      id: 'fallback_host',
      kind: 'fallback_host',
      host: fallbackHost,
      proxyJump: '',
      label: fallbackHost,
    });
  }

  return {
    primaryHost,
    fallbackHost,
    proxyJump,
    maxRetries,
    backoffMs,
    backoffMaxMs,
    jitterMs,
    connectTimeoutSec,
    controlPersistSec,
    controlMaster,
    routes,
  };
}

function normalizeBaseDir(dir) {
  const s = String(dir ?? '').trim();
  if (!s) return '';
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

export function chooseControlBaseDir(overrideDir) {
  // macOS sockaddr_un.sun_path is 104 bytes (103 + NUL) and OpenSSH appends a
  // 17-byte temporary listener suffix (.<16 random chars>) when binding ControlPath.
  // Keeping baseDir <= 55 UTF-8 bytes ensures baseDir + "/sn-XXXXXX/rN.sock" + 17 + NUL <= 104.
  const candidate = normalizeBaseDir(overrideDir || os.tmpdir());
  if (candidate && Buffer.byteLength(candidate, 'utf8') <= MAX_CONTROL_BASE_DIR_BYTES) {
    return candidate;
  }
  return '/tmp';
}

export function createSshSession(options = {}) {
  const env = options.env || process.env;
  const localCfg = options.localCfg || {};
  const cfg = resolveSshConfig(options, env, localCfg);
  const sshBin = options.sshBin || 'ssh';
  const execFn = options.execFileSyncFn || execFileSync;
  const sleepFn = options.sleepFn || sleepSyncMs;
  const randomFn = options.randomFn || Math.random;

  let controlDir = null;
  let closed = false;
  let activeRouteId = null;
  const socketByRouteId = new Map();
  const signalHandlers = new Map();

  const stats = {
    primaryHost: cfg.primaryHost,
    finalHost: null,
    proxyJump: null,
    routeKind: null,
    routeLabel: null,
    usedFallback: false,
    controlMaster: cfg.controlMaster,
    calls: 0,
    totalAttempts: 0,
    totalRetries: 0,
    reusedCalls: 0,
    routesTried: [],
  };

  function removeProcessListeners() {
    process.removeListener('exit', cleanupSync);
    for (const [sig, handler] of signalHandlers) {
      process.removeListener(sig, handler);
    }
    signalHandlers.clear();
  }

  function ensureControlDir() {
    if (!cfg.controlMaster) return null;
    if (controlDir) return controlDir;
    const baseDir = chooseControlBaseDir(options.controlBaseDir);
    controlDir = fs.mkdtempSync(path.join(baseDir, 'sn-'));
    try {
      fs.chmodSync(controlDir, 0o700);
    } catch {
      // Best-effort on platforms where chmod is unsupported.
    }
    process.once('exit', cleanupSync);
    for (const sig of CLEANUP_SIGNALS) {
      const handler = () => {
        removeProcessListeners();
        cleanupSync();
        if (process.listenerCount(sig) === 0) {
          try {
            process.kill(process.pid, sig);
          } catch {
            process.exit(sig === 'SIGINT' ? 130 : 143);
          }
        }
      };
      signalHandlers.set(sig, handler);
      process.once(sig, handler);
    }
    return controlDir;
  }

  function getSocketPath(route, routeIndex) {
    if (!cfg.controlMaster) return '';
    const existing = socketByRouteId.get(route.id);
    if (existing) return existing;
    const dir = ensureControlDir();
    const sock = path.join(dir, `r${routeIndex}.sock`);
    socketByRouteId.set(route.id, sock);
    return sock;
  }

  function teardownRouteSocket(route) {
    const sock = socketByRouteId.get(route.id);
    if (!sock || !fs.existsSync(sock)) return;
    try {
      execFn(
        sshBin,
        ['-O', 'exit', '-o', `ControlPath=${sock}`, '--', route.host],
        {
          env,
          stdio: 'ignore',
          timeout: 3000,
        },
      );
    } catch {
      // Socket may already be dead or mocked; continue to unlink.
    }
    try {
      fs.rmSync(sock, { force: true });
    } catch {
      // Ignore cleanup race.
    }
  }

  function cleanupSync() {
    if (closed) return;
    closed = true;
    for (const route of cfg.routes) {
      teardownRouteSocket(route);
    }
    if (controlDir) {
      try {
        fs.rmSync(controlDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors on exit.
      }
    }
  }

  function close() {
    removeProcessListeners();
    cleanupSync();
  }

  function buildSshArgs(route, socketPath, remoteCmdArgs) {
    const args = [
      '-o',
      'BatchMode=yes',
      '-o',
      `ConnectTimeout=${cfg.connectTimeoutSec}`,
      '-o',
      'ServerAliveInterval=10',
      '-o',
      'ServerAliveCountMax=2',
    ];
    if (cfg.controlMaster && socketPath) {
      args.push(
        '-o',
        'ControlMaster=auto',
        '-o',
        `ControlPath=${socketPath}`,
        '-o',
        `ControlPersist=${cfg.controlPersistSec}`,
      );
    }
    if (route.proxyJump) {
      args.push('-J', route.proxyJump);
    }
    args.push('--', route.host, ...remoteCmdArgs);
    return args;
  }

  function orderedRoutes() {
    const indexed = cfg.routes.map((route, idx) => ({ route, idx }));
    if (!activeRouteId) return indexed;
    const active = indexed.find((x) => x.route.id === activeRouteId);
    if (!active) return indexed;
    return [active, ...indexed.filter((x) => x.route.id !== activeRouteId)];
  }

  function recordRouteTried(label) {
    if (!stats.routesTried.includes(label)) {
      stats.routesTried.push(label);
    }
  }

  function exec(remoteCmdArgs, execOpts = {}) {
    if (closed) {
      throw new Error('SSH session has already been closed');
    }
    const routesToTry = orderedRoutes();
    const attemptHistory = [];
    let callAttempts = 0;
    let lastError = null;
    let lastRoute = routesToTry[0].route;

    for (const { route, idx } of routesToTry) {
      lastRoute = route;
      recordRouteTried(route.label);
      const socketPath = getSocketPath(route, idx);
      const maxAttemptsForRoute = 1 + cfg.maxRetries;

      for (let attempt = 1; attempt <= maxAttemptsForRoute; attempt++) {
        callAttempts += 1;
        stats.totalAttempts += 1;
        const hadSocketBefore = Boolean(socketPath && fs.existsSync(socketPath));
        const argv = buildSshArgs(route, socketPath, remoteCmdArgs);

        try {
          const stdout = execFn(sshBin, argv, {
            input: execOpts.input,
            encoding: execOpts.encoding ?? 'utf8',
            timeout: execOpts.timeout ?? 25000,
            maxBuffer: execOpts.maxBuffer ?? 8 * 1024 * 1024,
            env,
            stdio: ['pipe', 'pipe', 'pipe'],
          });

          activeRouteId = route.id;
          const retries = callAttempts - 1;
          stats.calls += 1;
          stats.totalRetries += retries;
          if (hadSocketBefore) stats.reusedCalls += 1;
          stats.finalHost = route.host;
          stats.proxyJump = route.proxyJump || null;
          stats.routeKind = route.kind;
          stats.routeLabel = route.label;
          stats.usedFallback = route.kind !== 'primary';

          return {
            stdout,
            meta: {
              primaryHost: cfg.primaryHost,
              finalHost: route.host,
              proxyJump: route.proxyJump || null,
              routeKind: route.kind,
              routeLabel: route.label,
              usedFallback: route.kind !== 'primary',
              attempts: callAttempts,
              retries,
              controlMaster: cfg.controlMaster,
              reusedMaster: hadSocketBefore,
              attemptHistory,
            },
          };
        } catch (err) {
          lastError = err;
          const transient = isTransientSshError(err);
          const { stderr, message } = extractErrorText(err);
          attemptHistory.push({
            route: route.label,
            attempt,
            transient,
            status: err?.status ?? null,
            code: err?.code ?? null,
            error: stderr || message,
          });

          // Clear potentially stale/broken mux socket before retrying or falling over.
          if (socketPath && fs.existsSync(socketPath)) {
            teardownRouteSocket(route);
          }

          if (!transient) {
            const retries = callAttempts - 1;
            stats.totalRetries += retries;
            const detail = stderr || message || String(err);
            const wrapped = new Error(detail);
            wrapped.cause = err;
            wrapped.status = err?.status;
            wrapped.code = err?.code;
            wrapped.stderr = stderr;
            wrapped.transient = false;
            wrapped.sshMeta = {
              primaryHost: cfg.primaryHost,
              finalHost: route.host,
              proxyJump: route.proxyJump || null,
              routeKind: route.kind,
              routeLabel: route.label,
              usedFallback: route.kind !== 'primary',
              attempts: callAttempts,
              retries,
              transient: false,
              attemptHistory,
            };
            throw wrapped;
          }

          if (attempt < maxAttemptsForRoute) {
            const delayMs = computeBackoffDelayMs(attempt, {
              backoffMs: cfg.backoffMs,
              backoffMaxMs: cfg.backoffMaxMs,
              jitterMs: cfg.jitterMs,
              randomFn,
            });
            sleepFn(delayMs);
          }
        }
      }
    }

    const retries = Math.max(0, callAttempts - 1);
    stats.totalRetries += retries;
    const { stderr, message } = extractErrorText(lastError);
    const baseDetail = stderr || message || 'SSH command failed';
    const routeSummary = routesToTry.map((r) => r.route.label).join(' -> ');
    const exhaustedErr = new Error(
      `${baseDetail} (after ${callAttempts} attempt${callAttempts === 1 ? '' : 's'} across ${routeSummary})`,
    );
    exhaustedErr.cause = lastError;
    exhaustedErr.status = lastError?.status;
    exhaustedErr.code = lastError?.code;
    exhaustedErr.stderr = stderr;
    exhaustedErr.transient = true;
    exhaustedErr.sshMeta = {
      primaryHost: cfg.primaryHost,
      finalHost: lastRoute.host,
      proxyJump: lastRoute.proxyJump || null,
      routeKind: lastRoute.kind,
      routeLabel: lastRoute.label,
      usedFallback: lastRoute.kind !== 'primary',
      attempts: callAttempts,
      retries,
      transient: true,
      routesTried: routesToTry.map((r) => r.route.label),
      attemptHistory,
    };
    throw exhaustedErr;
  }

  function getActiveRoute() {
    const active = cfg.routes.find((r) => r.id === activeRouteId) || cfg.routes[0];
    const idx = cfg.routes.indexOf(active);
    const socketPath = cfg.controlMaster ? getSocketPath(active, idx) : '';
    return {
      ...active,
      socketPath,
    };
  }

  function buildRsyncTransport() {
    const active = getActiveRoute();
    const parts = [
      sshBin,
      '-o',
      'BatchMode=yes',
      '-o',
      `ConnectTimeout=${cfg.connectTimeoutSec}`,
      '-o',
      'ServerAliveInterval=10',
      '-o',
      'ServerAliveCountMax=2',
    ];
    if (cfg.controlMaster && active.socketPath && SAFE_TOKEN_RE.test(active.socketPath)) {
      parts.push(
        '-o',
        'ControlMaster=auto',
        '-o',
        `ControlPath=${active.socketPath}`,
        '-o',
        `ControlPersist=${cfg.controlPersistSec}`,
      );
    }
    if (active.proxyJump) {
      const safeJump = validateProxyJump(active.proxyJump);
      if (safeJump) {
        parts.push('-J', safeJump);
      }
    }
    return {
      host: active.host,
      rsh: parts.join(' '),
    };
  }

  return {
    config: cfg,
    exec,
    close,
    getActiveRoute,
    buildRsyncTransport,
    getControlDir: () => controlDir,
    getStats: () => ({
      ...stats,
      routesTried: [...stats.routesTried],
    }),
  };
}

export function runSshCommand(options, remoteCmdArgs, execOpts = {}) {
  const session = createSshSession(options);
  try {
    return session.exec(remoteCmdArgs, execOpts);
  } finally {
    session.close();
  }
}
