/**
 * Shared zero-dependency Chrome binary resolver & headless CDP helpers
 * for macOS (dev) and Linux (GitHub Actions ubuntu-latest) verification scripts.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const MAC_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

const LINUX_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
];

const PATH_BINARIES = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
];

function findInPath(name) {
  try {
    const out = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out && fs.existsSync(out) ? out : null;
  } catch {
    return null;
  }
}

export function resolveChromeBinary() {
  const fromEnv = (process.env.CHROME_BIN || '').trim();
  if (fromEnv) {
    if (fs.existsSync(fromEnv)) return fromEnv;
    const hit = findInPath(fromEnv);
    if (hit) return hit;
    throw new Error(`CHROME_BIN is set to '${fromEnv}', but that executable does not exist.`);
  }

  const list = process.platform === 'darwin'
    ? [...MAC_CANDIDATES, ...LINUX_CANDIDATES]
    : [...LINUX_CANDIDATES, ...MAC_CANDIDATES];

  for (const p of list) {
    if (fs.existsSync(p)) return p;
  }
  for (const name of PATH_BINARIES) {
    const hit = findInPath(name);
    if (hit) return hit;
  }
  throw new Error(
    'No Chrome/Chromium binary found. Install Google Chrome/Chromium or set CHROME_BIN=/path/to/chrome.',
  );
}

export function buildHeadlessChromeArgs({ userDir, url, width = 1280, height = 720, debugPort = 0 }) {
  const args = [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDir}`,
    `--window-size=${width},${height}`,
    '--disable-gpu-sandbox',
    '--disable-dev-shm-usage',
    '--disable-features=CalculateNativeWinOcclusion',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--no-first-run',
    '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
  ];
  if (process.platform === 'linux' || process.env.CI === 'true') {
    args.push('--no-sandbox', '--disable-setuid-sandbox');
  }
  if (url) args.push(url);
  return args;
}

/**
 * Filter harmless browser-canceled / favicon noise while keeping every real failure.
 */
export function isRelevantNetworkFailure(url, errorText = '') {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return false;
  // Local test servers do not serve external fonts/analytics; still catch local/app failures.
  if (errorText === 'net::ERR_ABORTED') return false;
  return true;
}
