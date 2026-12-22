#!/usr/bin/env node
// npm run build first. Emulate a pinned, older media pack without any network I/O.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { build } from 'vite';

const manifest = JSON.parse(readFileSync('dist/assets-manifest.json', 'utf8'));
const media = manifest.entries.filter((entry) =>
  /festival-|battle_route11_windmill/.test(entry.path),
);
assert.equal(media.length, 8);
const mirror = 'https://media.invalid/pinned';
process.env.VITE_ASSET_VERSION = 'older-pack';
process.env.VITE_ASSET_MIRRORS = 'test|Mirror|' + mirror + '|webp+range';
const result = await build({
  configFile: false,
  envDir: import.meta.dirname,
  logLevel: 'silent',
  publicDir: false,
  build: {
    write: false,
    target: 'es2022',
    lib: { entry: 'src/utils/assetUrl.ts', formats: ['es'], fileName: 'router' },
  },
});
const chunk = (Array.isArray(result) ? result[0] : result).output.find((file) => file.type === 'chunk');
const router = await import('data:text/javascript;base64,' + Buffer.from(chunk.code).toString('base64'));
assert.equal(router.CDN_BASE, mirror);
assert(router.getAssetCandidates('./assets/maps/map_route11.jpg')[0].startsWith(mirror));
assert(router.getAssetCandidates('./assets/maps/map_shanbei.jpg')[0].startsWith(mirror));
assert.equal(router.extractCanonicalAssetPath('./assets/items/ball.webp?v=1'), './assets/items/ball.png');
for (const { path, bytes } of media) {
  assert.equal(statSync('dist/' + path).size, bytes);
  assert.equal(router.extractCanonicalAssetPath(path + '?v=x'), path);
  assert.deepEqual(router.getAssetCandidates(path), [path + '?v=older-pack']);
}
console.log('PASS  8 bundled scenes and originals, older mirror routing and PNG aliases');
