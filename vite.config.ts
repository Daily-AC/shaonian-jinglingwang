import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite';
import { islandChartFiles, islandFiles } from './src/data/exp1Assets.ts';
import react from '@vitejs/plugin-react';
import { WINDMILL_ARENA } from './src/data/scenery.ts';

export interface AssetManifestEntry {
  path: string; // canonical './assets/...'
  bytes: number;
  pack: 'boot' | 'multiplayer' | 'video' | 'ondemand';
  group: 'ui' | 'items' | 'npcs' | 'costumes' | 'maps' | 'sprites' | 'audio' | 'video' | 'v2' | 'v3-scenes';
}

export interface AssetManifest {
  version: string;
  generatedAt: string;
  totalBytes: number;
  packs: {
    boot: { count: number; bytes: number };
    multiplayer: { count: number; bytes: number };
    video: { count: number; bytes: number };
    ondemand: { count: number; bytes: number };
  };
  entries: AssetManifestEntry[];
}

const MANIFEST_CATEGORIES = ['maps', 'sprites', 'npcs', 'items', 'ui', 'audio', 'video', 'v2', 'v3-scenes'] as const;
type ManifestCategory = (typeof MANIFEST_CATEGORIES)[number];

const FORBIDDEN_MANIFEST_EXT_RE = /\.(?:js|mjs|cjs|css|html|htm|wasm|map|ts|tsx|sh)$/i;
const ALLOWED_MANIFEST_MEDIA_EXT_RE = /\.(?:webp|png|jpe?g|gif|mp3|m4a|ogg|mp4|woff2)$/i;

const islandMedia = new Set([...islandFiles(), ...islandChartFiles(), 'audio/bgm_route.mp3', 'audio/bgm_town.mp3']);
const onDemandMedia = new Set([
  ...islandMedia,
  'maps/map_shanbei_harbor.4f621bc7.jpg',
  'npcs/emily.png', 'npcs/jiggs.png', 'npcs/celia.png', 'npcs/drj.png',
  'sprites/wushitanglang.png', 'sprites/wushitanglang_shiny.png',
  'sprites/nianshou.png', 'sprites/nianshou_shiny.png',
  'sprites/nianshou_hurt.png', 'sprites/nianshou_shiny_hurt.png',
  'v2/battle/vfx/sig_nianshou_burst.png',
  'ui/newyear-nianshou-banner.webp',
  'ui/ny27_title_logo.png',
  'ui/ny27_frame_ornament.png',
  'ui/ny27_frame_ornament_portrait.png',
  'ui/ny27_cta_button.png',
  'ui/ny27_name_plaque.png',
]);
const BOOT_MAP_FILES = new Set([
  'map_home_ghibli.jpg',
  'map_home.jpg',
  'map_route11_ghibli.jpg',
  path.basename(WINDMILL_ARENA),
  'world_map.jpg',
  'splash_cover.jpg',
  'story_prologue_ghibli.jpg',
]);

const BOOT_V2_HERO_REL_PATHS = new Set([
  'onboarding/trainer_boy_v2.png',
  'onboarding/trainer_girl_v2.png',
  'overworld/hero_boy_v2_f_idle.png',
  'overworld/hero_boy_v2_f_step1.png',
  'overworld/hero_boy_v2_f_step2.png',
  'overworld/hero_boy_v2_b_idle.png',
  'overworld/hero_boy_v2_b_step1.png',
  'overworld/hero_girl_v2_f_idle.png',
  'overworld/hero_girl_v2_f_step1.png',
  'overworld/hero_girl_v2_f_step2.png',
  'overworld/hero_girl_v2_b_idle.png',
  'overworld/hero_girl_v2_b_step1.png',
  'overworld/npc_xiaowu_v2.png',
  'overworld/npc_jenny_v2.png',
]);

// Actual 3 starter lines (base + Mega) and Route 11 early wild spawns in public/assets/sprites
const BOOT_SPRITE_STEMS = new Set([
  'youyalu',
  'huoxintu',
  'boboxiong',
  'caojingshou',
  'yanjingtu',
  'shuijingxiong',
  'xiaoshun',
  'mianmianqiu',
  'bobo',
  'zuandishu',
]);

function shouldIgnoreAssetFile(name: string): boolean {
  if (!name || name === '.DS_Store' || name.startsWith('._')) return true;
  if (name === '_headers' || name === 'manifest.json') return true;
  if (/^probe\./i.test(name)) return true;
  // Media-only redline: never emit executable JS/CSS/HTML into the media CDN manifest.
  if (FORBIDDEN_MANIFEST_EXT_RE.test(name)) return true;
  return false;
}

function isBootSpriteFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const stem = dot > 0 ? lower.slice(0, dot) : lower;
  for (const s of BOOT_SPRITE_STEMS) {
    if (stem === s || stem.startsWith(`${s}_`)) return true;
  }
  return false;
}

export function classifyAsset(
  category: ManifestCategory,
  relInCategory: string,
  filename: string,
): { pack: AssetManifestEntry['pack']; group: AssetManifestEntry['group'] } {
  const lowerFile = filename.toLowerCase();
  if (onDemandMedia.has(category + '/' + relInCategory)) return { pack: 'ondemand', group: category };
  switch (category) {
    case 'video':
      return { pack: 'video', group: 'video' };
    case 'ui':
      return { pack: 'boot', group: 'ui' };
    case 'items':
      return { pack: 'boot', group: 'items' };
    case 'npcs': {
      const lowerRel = relInCategory.toLowerCase();
      if (
        lowerRel === 'hero_boy.png' ||
        lowerRel === 'hero_girl.png' ||
        lowerRel === 'xiaowu.png' ||
        lowerRel === 'jenny.png' ||
        lowerRel.startsWith('walk/')
      ) {
        return { pack: 'ondemand', group: 'npcs' };
      }
      const isCostume = lowerRel.startsWith('costumes/');
      return { pack: 'boot', group: isCostume ? 'costumes' : 'npcs' };
    }
    case 'maps':
      return { pack: BOOT_MAP_FILES.has(lowerFile) ? 'boot' : 'multiplayer', group: 'maps' };
    case 'audio':
      return { pack: 'multiplayer', group: 'audio' };
    case 'sprites':
      return { pack: isBootSpriteFilename(lowerFile) ? 'boot' : 'multiplayer', group: 'sprites' };
    case 'v3-scenes':
      return { pack: 'ondemand', group: category };
    case 'v2':
      // Core V2 hero portraits & walk frames preload at boot; remaining V2 modal art loads on-demand.
      return {
        pack: BOOT_V2_HERO_REL_PATHS.has(relInCategory.toLowerCase()) ? 'boot' : 'ondemand',
        group: 'v2',
      };
  }
}

function readReleaseVersion(rootDir: string, envVersion?: string): string {
  const fromEnv = (envVersion ?? process.env.VITE_ASSET_VERSION ?? '').trim();
  if (fromEnv) return fromEnv;
  try {
    const raw = fs.readFileSync(path.join(rootDir, 'releases', 'changelog.json'), 'utf8');
    const parsed = JSON.parse(raw) as { releases?: Array<{ version?: unknown }> };
    const first = parsed.releases?.[0]?.version;
    if (typeof first === 'string' && first.trim()) {
      return first.trim();
    }
  } catch {
    // Fallback when changelog.json is absent
  }
  return 'v0';
}

interface ScannedFile {
  absPath: string;
  canonPath: string;
  bytes: number;
  mtimeMs: number;
  pack: AssetManifestEntry['pack'];
  group: AssetManifestEntry['group'];
}

function walkCategoryFiles(
  assetsRoot: string,
  category: ManifestCategory,
  dir: string,
  relPrefix: string,
  out: ScannedFile[],
): void {
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const lowerFiles = new Set<string>();
  for (const d of dirents) {
    if (d.isFile()) lowerFiles.add(d.name.toLowerCase());
  }

  dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const d of dirents) {
    if (shouldIgnoreAssetFile(d.name)) continue;
    const absPath = path.join(dir, d.name);
    const relInCategory = relPrefix ? `${relPrefix}/${d.name}` : d.name;

    if (d.isDirectory()) {
      walkCategoryFiles(assetsRoot, category, absPath, relInCategory, out);
      continue;
    }
    if (!d.isFile()) continue;
    if (!ALLOWED_MANIFEST_MEDIA_EXT_RE.test(d.name)) continue;

    // Never duplicate side-by-side lossless .webp when canonical .png exists;
    // assetUrl() selects .webp transparently at runtime.
    const lowerName = d.name.toLowerCase();
    if (lowerName.endsWith('.webp')) {
      const pngSibling = `${lowerName.slice(0, -5)}.png`;
      if (lowerFiles.has(pngSibling)) continue;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    const { pack, group } = classifyAsset(category, relInCategory, d.name);
    out.push({
      absPath,
      canonPath: `./assets/${category}/${relInCategory}`,
      bytes: stat.size,
      mtimeMs: stat.mtimeMs,
      pack,
      group,
    });
  }
}

function buildAssetsManifest(
  rootDir: string,
  publicDir: string,
  envVersion?: string,
  prevCache?: { sig: string; json: string },
): { sig: string; json: string; manifest?: AssetManifest } {
  const assetsRoot = path.join(publicDir, 'assets');
  const scanned: ScannedFile[] = [];

  for (const category of MANIFEST_CATEGORIES) {
    walkCategoryFiles(assetsRoot, category, path.join(assetsRoot, category), '', scanned);
  }
  scanned.sort((a, b) => (a.canonPath < b.canonPath ? -1 : a.canonPath > b.canonPath ? 1 : 0));

  const releaseVer = readReleaseVersion(rootDir, envVersion);
  const sig = `${releaseVer}|${scanned.map((f) => `${f.canonPath}:${f.bytes}:${f.mtimeMs}`).join(';')}`;
  if (prevCache && prevCache.sig === sig) {
    return prevCache;
  }

  const contentHash = crypto.createHash('sha1');
  const packs: AssetManifest['packs'] = {
    boot: { count: 0, bytes: 0 },
    multiplayer: { count: 0, bytes: 0 },
    video: { count: 0, bytes: 0 },
    ondemand: { count: 0, bytes: 0 },
  };
  let totalBytes = 0;
  const entries: AssetManifestEntry[] = [];

  for (const file of scanned) {
    const fileBuf = fs.readFileSync(file.absPath);
    const fileSha = crypto.createHash('sha1').update(fileBuf).digest('hex');
    contentHash.update(`${file.canonPath}\0${file.bytes}\0${fileSha}\n`);

    entries.push({
      path: file.canonPath,
      bytes: file.bytes,
      pack: file.pack,
      group: file.group,
    });
    totalBytes += file.bytes;
    packs[file.pack].count += 1;
    packs[file.pack].bytes += file.bytes;
  }

  const hash10 = contentHash.digest('hex').slice(0, 10);
  const manifest: AssetManifest = {
    version: `${releaseVer}-${hash10}`,
    generatedAt: new Date().toISOString(),
    totalBytes,
    packs,
    entries,
  };

  return { sig, json: JSON.stringify(manifest), manifest };
}

function snjlwAssetsManifestPlugin(): Plugin {
  let rootDir = process.cwd();
  let publicDir = path.resolve(rootDir, 'public');
  let outDir = 'dist';
  let envAssetVersion: string | undefined;
  let devCache: { sig: string; json: string } | undefined;

  return {
    name: 'snjlw-assets-manifest',
    configResolved(config: ResolvedConfig) {
      rootDir = config.root;
      publicDir = config.publicDir;
      outDir = config.build.outDir;
      envAssetVersion = config.env?.VITE_ASSET_VERSION;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqPath = (req.url ?? '').split('?')[0];
        if (reqPath === '/sw.js') {
          res.setHeader('Cache-Control', 'no-cache');
          next();
          return;
        }
        if (reqPath !== '/assets-manifest.json') {
          next();
          return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        devCache = buildAssetsManifest(rootDir, publicDir, envAssetVersion, devCache);
        const body = Buffer.from(devCache.json, 'utf8');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Content-Length', String(body.byteLength));
        res.end(req.method === 'HEAD' ? undefined : body);
      });
    },
    writeBundle(outputOptions) {
      const targetDir = outputOptions.dir
        ? path.resolve(rootDir, outputOptions.dir)
        : path.resolve(rootDir, outDir);
      const built = buildAssetsManifest(rootDir, publicDir, envAssetVersion);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'assets-manifest.json'), built.json, 'utf8');
    },
  };
}

// A complete install stores just a sentinel. Partial local reviews only list exceptions.
const exists = (file: string) => fs.existsSync(path.join('public/assets', file));
const visuals = [...islandMedia];
const available = visuals.filter(exists);
const missing = visuals.filter(f => !available.includes(f));
export default defineConfig({
  define: {
    __ISLAND_FILES__: JSON.stringify(available.length <= missing.length ? available : ['*', ...missing]),
  },
  plugins: [react(), snjlwAssetsManifestPlugin()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8795',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8795',
        ws: true,
      },
    },
  },
  build: {
    // Pin Safari 14+ baseline explicitly so future Vite upgrades do not silently
    // raise syntax output beyond older iOS Safari WebKit engines.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    outDir: 'dist',
    assetsInlineLimit: 4096,
    // Keep the public world exports for Node. Only load reference text
    // when opening the quiz or the guide and museum windows.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/src/data/quizQuestions.ts')) return 'quizQuestions';
          if (id.endsWith('/src/data/museumArchive.ts')) return 'museumArchive';
          if (id.endsWith('/src/v2/data/spriteAnchors.json')) return 'spriteAnchors';
          if (id.endsWith('/src/data/spritesV3Imported.ts')) return 'spritesV3';
        },
      },
    },
  },
});
