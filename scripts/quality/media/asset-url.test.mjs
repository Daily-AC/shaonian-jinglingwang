import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyLocalAssetFallback,
  parseMirrorSpecs,
} from '../../../src/utils/assetUrl.ts';

test('accepts all mirror formats, trims fields and assigns IDs after filtering duplicates', () => {
  const input = [
    '  https://first.invalid/path/// ',
    'https://first.invalid/path',
    ' ', 'origin|https://blocked.invalid', '|https://missing.invalid',
    'docs|file://local',
    ' e | HTTP://second.invalid/',
    'e|already used|https://duplicate.invalid',
    'https://third.invalid',
    'n | North | https://north.invalid//// | WebP + RANGE ; qV ',
    's||https://south.invalid|media/ver',
    'w|West|https://west.invalid',
  ].join(',');
  assert.deepEqual(parseMirrorSpecs(input, 'https://unused.invalid'), [
    { id: 'm1', label: '镜像 1', baseUrl: 'https://first.invalid/path', webp: false, range: false, queryVer: false },
    { id: 'e', label: 'e', baseUrl: 'HTTP://second.invalid', webp: false, range: false, queryVer: false },
    { id: 'm3', label: '镜像 3', baseUrl: 'https://third.invalid', webp: false, range: false, queryVer: false },
    { id: 'n', label: 'North', baseUrl: 'https://north.invalid', webp: true, range: true, queryVer: true },
    { id: 's', label: 's', baseUrl: 'https://south.invalid', webp: false, range: true, queryVer: true },
    { id: 'w', label: 'West', baseUrl: 'https://west.invalid', webp: false, range: false, queryVer: false },
  ]);
});

test('only uses the legacy CDN setting for an empty mirror list and a web URL', () => {
  assert.deepEqual(parseMirrorSpecs(''), []);
  assert.deepEqual(parseMirrorSpecs('', 'ftp://cdn.invalid/'), []);
  assert.deepEqual(parseMirrorSpecs('invalid', 'https://unused.invalid'), []);
  assert.deepEqual(parseMirrorSpecs('   ', 'HTTP://fallback.invalid/root////'), [{
    id: 'cdn', label: '默认加速', baseUrl: 'HTTP://fallback.invalid/root',
    webp: false, range: true, queryVer: false,
  }]);
});

test('a failed WebP alternative advances once to PNG and exhaustion stays with that image', () => {
  const img = {
    src: './assets/sprites/guest.webp',
    getAttribute(name) { return name === 'src' ? this.src : null; },
    dataset: {},
  };
  assert.equal(applyLocalAssetFallback(img), true);
  assert.equal(img.src, './assets/sprites/guest.png');
  assert.deepEqual(img.dataset, {
    assetCanon: './assets/sprites/guest.png', assetFallbackIdx: '0', cdnFallbackApplied: '1',
  });

  // The component now owns its same-origin PNG error, with no more requests.
  assert.equal(applyLocalAssetFallback(img), false);
  assert.equal(img.dataset.assetFallbackIdx, '1');
  assert.equal(img.src, './assets/sprites/guest.png');

  // A list may reuse the very same element for a different sprite.
  img.src = './assets/sprites/next.webp';
  assert.equal(applyLocalAssetFallback(img), true);
  assert.equal(img.src, './assets/sprites/next.png');
  assert.equal(img.dataset.assetFallbackIdx, '0');
  assert.equal(img.dataset.assetCanon, img.src);
});

test('a canonical PNG or unrecognized image is left for component-specific error handling', () => {
  const img = { src: './assets/sprites/guest.png', getAttribute: () => null, dataset: {} };
  assert.equal(applyLocalAssetFallback(img), false);
  assert.equal(img.src, './assets/sprites/guest.png');
  assert.equal(img.dataset.assetFallbackIdx, '1');
  const unrelated = { src: 'https://unrelated.invalid/face.png', getAttribute: () => null, dataset: {} };
  assert.equal(applyLocalAssetFallback(unrelated), false);
  assert.deepEqual(unrelated.dataset, {});
});
