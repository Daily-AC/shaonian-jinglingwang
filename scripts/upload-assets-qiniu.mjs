#!/usr/bin/env node
/**
 * Optional helper: upload `public/assets/{maps,sprites,npcs,items,ui,audio,video,v2}`
 * to an external static-media CDN (NEVER upload executable JS/CSS/HTML!).
 *
 * Required env vars:
 *   CDN_DOMAIN            e.g. https://cdn.example.com
 *   QINIU_UPLOAD_SCRIPT   path to your local uploader CLI returning JSON `{ url, size, hash }`
 * Optional env var:
 *   QINIU_DIR_PREFIX      object key prefix (default: snjlw/v4)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const QINIU_SCRIPT = process.env.QINIU_UPLOAD_SCRIPT || '';
const PREFIX = process.env.QINIU_DIR_PREFIX || 'snjlw/v4';
const CDN_DOMAIN = (process.env.CDN_DOMAIN || '').replace(/\/+$/, '');
if (!QINIU_SCRIPT || !CDN_DOMAIN) {
  console.error('Error: set QINIU_UPLOAD_SCRIPT and CDN_DOMAIN environment variables first.');
  process.exit(1);
}
const CATEGORIES = ['maps', 'sprites', 'npcs', 'items', 'ui', 'audio', 'video', 'v2', 'v3-scenes'];
const FORBIDDEN_CDN_EXT_RE = /\.(?:js|mjs|cjs|css|html|htm|wasm|map|ts|tsx|sh)$/i;
const ALLOWED_MEDIA_EXT_RE = /\.(?:webp|png|jpe?g|gif|mp3|m4a|ogg|mp4|woff2)$/i;

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile() && !entry.name.startsWith('.')) {
      if (FORBIDDEN_CDN_EXT_RE.test(entry.name)) {
        throw new Error(`MEDIA_CDN_REDLINE_VIOLATION: refusing to upload non-media file ${full}`);
      }
      if (!ALLOWED_MEDIA_EXT_RE.test(entry.name)) {
        continue;
      }
      out.push(full);
    }
  }
  return out.sort();
}

async function uploadOne(filePath) {
  const rel = path.relative(ASSETS_DIR, filePath).replace(/\\/g, '/');
  const key = `${PREFIX}/${rel}`;
  const { stdout } = await execFileAsync(
    process.execPath,
    [QINIU_SCRIPT, filePath, '--key', key, '--json'],
    { maxBuffer: 4 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout.trim());
  if (!parsed?.url) {
    throw new Error(`Missing URL in qiniu-upload output for ${rel}: ${stdout}`);
  }
  return { rel, key, url: parsed.url, size: parsed.size ?? fs.statSync(filePath).size, hash: parsed.hash ?? null };
}

async function verifyUrl(entry) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(entry.url, { method: 'HEAD', signal: AbortSignal.timeout(15000) });
      const len = Number(res.headers.get('content-length') || '0');
      if (res.status === 200 && len > 0) {
        return { ...entry, httpStatus: res.status, contentLength: len };
      }
      lastErr = new Error(`status=${res.status}, content-length=${len}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
  throw new Error(`CDN verify failed for ${entry.url}: ${lastErr?.message || lastErr}`);
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function main() {
  if (!fs.existsSync(QINIU_SCRIPT)) {
    throw new Error(`qiniu-upload.mjs not found at ${QINIU_SCRIPT}`);
  }
  const verifyOnly = process.argv.includes('--verify-only');
  const files = CATEGORIES.flatMap((cat) => walkFiles(path.join(ASSETS_DIR, cat)));
  console.log(`Found ${files.length} asset files across [${CATEGORIES.join(', ')}]`);

  let uploaded;
  if (verifyOnly) {
    uploaded = files.map((filePath) => {
      const rel = path.relative(ASSETS_DIR, filePath).replace(/\\/g, '/');
      const key = `${PREFIX}/${rel}`;
      return {
        rel,
        key,
        url: `${CDN_DOMAIN}/${key.split('/').map(encodeURIComponent).join('/')}`,
        size: fs.statSync(filePath).size,
        hash: null,
      };
    });
  } else {
    let uploadedCount = 0;
    uploaded = await runPool(files, 8, async (file) => {
      const res = await uploadOne(file);
      uploadedCount += 1;
      if (uploadedCount % 40 === 0 || uploadedCount === files.length) {
        console.log(`Uploaded ${uploadedCount}/${files.length}: ${res.url}`);
      }
      return res;
    });
  }

  console.log(`Verifying HTTP 200 + Content-Length > 0 for all ${uploaded.length} URLs...`);
  const verified = await runPool(uploaded, 4, verifyUrl);

  const byCategory = {};
  for (const item of verified) {
    const cat = item.rel.split('/')[0];
    byCategory[cat] = (byCategory[cat] || 0) + 1;
  }

  const manifest = {
    timestamp: new Date().toISOString(),
    cdnBase: `${CDN_DOMAIN}/${PREFIX}`,
    totalFiles: verified.length,
    byCategory,
    sampleUrls: {
      splash_cover: verified.find((x) => x.rel === 'maps/splash_cover.jpg')?.url ?? null,
      map_route11: verified.find((x) => x.rel === 'maps/map_route11.jpg')?.url ?? null,
      youyalu: verified.find((x) => x.rel === 'sprites/youyalu.png')?.url ?? null,
      bgm_piano: verified.find((x) => x.rel === 'audio/bgm_piano.mp3')?.url ?? null,
    },
    files: verified,
  };

  fs.mkdirSync(path.join(ROOT, '.shots'), { recursive: true });
  const manifestPath = path.join(ROOT, '.shots', 'qiniu-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`All ${verified.length} files uploaded & verified HTTP 200!`);
  console.log(`CDN Base: ${manifest.cdnBase}`);
  console.log(`Manifest: ${manifestPath}`);
}

main().catch((err) => {
  console.error('UPLOAD FAILED:', err?.stack || err);
  process.exit(1);
});
