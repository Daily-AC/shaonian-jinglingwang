#!/usr/bin/env node
// Dry run: node scripts/sync-exp1-assets.mjs <review-root>
// After art approval, add --apply. --check validates the installed release tree.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { ISLAND_ART, ISLAND_IDS, islandChartFiles, islandFiles } from '../src/data/exp1Assets.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
// Only allow the known 13 media destinations, never a path from the external manifest.
const flag = args.indexOf('--worldmap-dir');
if (flag !== -1 && (!args[flag + 1] || args[flag + 1].startsWith('--'))) throw Error('Missing world map directory');
const chartDir = flag < 0 ? null : path.resolve(args.splice(flag, 2)[1]);
const layoutFile = path.join(root, 'src/v2/data/islandChart.json');
const check = args.length === 1 && args[0] === '--check';
const apply = args.at(-1) === '--apply';
if (apply) args.pop();
const mapOnly = chartDir && args.length === 0;
if (!check && !mapOnly && (!args[0] || args[0].startsWith('-') || args.length > 1)) {
  throw Error('Usage: sync-exp1-assets.mjs [<review-root>] [--worldmap-dir <directory>] [--apply] | --check');
}
const source = check || mapOnly ? root : path.resolve(args[0]);
const publicDir = path.join(root, 'public/assets');
const art = path.join(source, 'exp1-art');
const scenes = path.join(source, 'exp1-scenes');
const hashes = new Map();
if (!check && !mapOnly) {
  const sceneList = JSON.parse(fs.readFileSync(path.join(scenes, 'scenes-manifest.json'), 'utf8'));
  for (const row of [...sceneList.scenes, ...sceneList.audio.map((a) => a.mp3)]) {
    hashes.set(path.parse(row.path).name, row.sha256);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(art, 'batch1-manifest.json'), 'utf8'));
  for (const row of [...manifest.pets, ...manifest.npcs, ...manifest.badges]) {
    if (row.artKey && row.artKey !== ISLAND_ART[row.key]) throw Error('Unexpected sprite key: ' + row.key);
    hashes.set(row.key, row.sha256);
  }
}
const spriteKey = new Map(Object.entries(ISLAND_ART).map(([key, stem]) => [stem, key]));
const files = mapOnly ? [] : islandFiles();
const oldLayout = fs.readFileSync(layoutFile, 'utf8');
let nextLayout;
if (chartDir) {
  const chart = JSON.parse(fs.readFileSync(path.join(chartDir, 'worldmap-manifest.json'), 'utf8'));
  if (chart.canvas.width !== 1280 || chart.canvas.height !== 720 || Object.keys(chart.layout).length !== 19) {
    throw Error('Expected a 1280x720 map with 19 nodes');
  }
  const layout = {};
  for (const id of ISLAND_IDS) {
    const { x, y, width } = chart.layout[id] ?? {};
    if (
      ![x, y].every(Number.isFinite) || x < 60 || x > 1220 || y < 85 || y > 620 ||
      (width !== undefined && (!Number.isFinite(width) || width < 40 || width > 150))
    ) throw Error('Bad coordinates: ' + id);
    layout[id] = { x, y, width };
  }
  nextLayout = JSON.stringify(layout, null, 2) + '\n';
  for (const file of islandChartFiles()) {
    const rel = file.slice('v2/world-map/'.length);
    const rows = chart.files.filter((r) => r.path === rel && r.runtime);
    if (rows.length !== 1 || !/^[a-f0-9]{64}$/.test(rows[0].sha256)) throw Error('Missing map hash: ' + rel);
    hashes.set(path.parse(file).name, rows[0].sha256);
  }
}
if (chartDir || (check && Object.keys(JSON.parse(oldLayout)).length)) files.push(...islandChartFiles());
for (const track of ['bgm_route', 'bgm_town']) {
  const file = 'audio/' + track + '.mp3';
  if (!mapOnly && fs.existsSync(path.join(check ? publicDir : scenes, file))) files.push(file);
}
const jobs = files.map((rel) => {
  const dest = path.join(publicDir, rel);
  const file = path.basename(rel);
  const stem = path.parse(file).name;
  const key = spriteKey.get(stem) ?? stem;
  let src = dest;
  if (!check) {
    if (rel.startsWith('v2/world-map/')) src = path.join(chartDir, rel.slice('v2/world-map/'.length));
    else if (rel.startsWith('maps/')) src = path.join(scenes, file.startsWith('battle_') ? 'battle' : 'maps', file);
    else if (rel.startsWith('audio/')) src = path.join(scenes, rel);
    else if (rel.startsWith('sprites/')) src = path.join(art, 'sprites', key + '.png');
    else src = path.join(art, rel.replace(/^v2\//, ''));
  }
  return { rel, src, dest, key };
});
const missing = jobs.filter((j) =>
  !fs.existsSync(j.src) || !fs.lstatSync(j.src).isFile() || !fs.statSync(j.src).size
);
if (missing.length) throw Error('EXP-1 missing media: ' + missing.map((j) => j.rel).join(', '));
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (!check) {
  for (const j of jobs) {
    if (hashes.get(j.key) !== hash(j.src)) throw Error('Review hash mismatch: ' + j.key);
    if (fs.existsSync(j.dest) && (fs.lstatSync(j.dest).isSymbolicLink() || hash(j.dest) !== hash(j.src))) {
      throw Error('Refusing to overwrite different art: ' + j.rel);
    }
  }
}
function python(args, input) {
  const p = spawnSync('python3', args, { cwd: root, input, encoding: 'utf8' });
  if (p.status !== 0) throw Error(p.stderr || 'Artwork verification failed');
}
python([
  '-c',
  `
import sys,json
from PIL import Image
for j in json.load(sys.stdin):
    name=j["rel"]
    if name.endswith(".mp3"):
        with open(j["src"],"rb") as f:
            h=f.read(3)
            if h!=b"ID3" and h[0]!=255: raise ValueError(name)
        continue
    im=Image.open(j["src"])
    im.load()
    if name.endswith('island_tour_scroll_base.jpg') and im.size!=(1280,720): raise ValueError(name)
    if name.endswith(".jpg"):
        if im.format!="JPEG" or min(im.size)<360: raise ValueError(name)
    else:
        if im.format!="PNG" or 'A' not in im.getbands() or min(im.size)<128: raise ValueError(name)
        h=im.getchannel("A").histogram()
        if min(h[0],sum(h[220:]))<im.width*im.height*.025: raise ValueError("Invalid alpha: "+name)
`,
], JSON.stringify(jobs));
if (apply) {
  const changed = [];
  const anchorFile = path.join(root, 'src/v2/data/spriteAnchors.json');
  const previous = fs.readFileSync(anchorFile);
  try {
    for (const { src, dest } of jobs) {
      if (fs.existsSync(dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
      changed.push(dest);
      if (hash(src) !== hash(dest)) throw Error('Media verification failed');
    }
    if (!mapOnly) python(['scripts/build-sprite-anchors.py']);
    if (chartDir && nextLayout !== oldLayout) fs.writeFileSync(layoutFile, nextLayout);
    const verify = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--check'], {
      cwd: root,
      stdio: 'inherit',
    });
    if (verify.status !== 0) throw Error('Incomplete installation');
  } catch (error) {
    for (const f of changed) fs.rmSync(f, { force: true });
    if (!mapOnly) fs.writeFileSync(anchorFile, previous);
    if (chartDir) fs.writeFileSync(layoutFile, oldLayout);
    throw error;
  }
}
if (check) {
  const { anchors } = JSON.parse(fs.readFileSync(path.join(root, 'src/v2/data/spriteAnchors.json'), 'utf8'));
  for (const j of jobs.filter((j) => /^(sprites|npcs)\//.test(j.rel))) {
    if (!anchors['./assets/' + j.rel]) throw Error('Missing anchor: ' + j.rel);
  }
}
console.log(
  'EXP-1 ' + (check ? 'installed check' : apply ? 'installed' : 'dry run') + ' OK · ' + jobs.length + ' files',
);
