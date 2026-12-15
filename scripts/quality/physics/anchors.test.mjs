import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNormalizedDisplaySize,
  getSpriteAnchor,
  listAnchorKeys,
  getAnchorCatalogCount,
  normalizeAnchorKey,
  resolveSpritePlacement,
} from '../../../src/v2/runtime/spriteAnchors.ts';

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' differs from ' + y);
test('asset aliases, local URLs, the missing-portrait fallback and the image size cap', () => {
  const key = './assets/sprites/huoxintu.png';
  for (const url of [key, key.slice(1), key.slice(2), ' ' + key + '?v=2#token', key + '#team?other=1']) {
    assert.equal(normalizeAnchorKey(url), key);
    assert.equal(getSpriteAnchor(url), getSpriteAnchor(key));
  }
  assert.equal(normalizeAnchorKey('  retired.png#lost  '), 'retired.png');
  assert.equal(normalizeAnchorKey(''), '');
  const unknown = getSpriteAnchor('retired.png');
  assert.deepEqual(computeNormalizedDisplaySize(unknown, 85), { drawHeight: 100, drawWidth: 100 });
  assert.deepEqual(
    computeNormalizedDisplaySize({ ...unknown, width: 480, height: 320, visibleHeightRatio: 0.12 }, 100),
    { drawHeight: 145, drawWidth: 217.5 },
  );
  assert.deepEqual(
    computeNormalizedDisplaySize({ ...unknown, width: 48, height: 0, visibleHeightRatio: 2 }, 100),
    { drawHeight: 100, drawWidth: 4800 },
  );
  assert.equal(computeNormalizedDisplaySize({ ...unknown, visibleHeightRatio: 0 }, 90, 500).drawHeight, 200);
});

test('all catalog sprites stand at the same ground contact when mirrored; optical centers, shadows and heads track the pose', () => {
  const keys = listAnchorKeys();
  assert.equal(getAnchorCatalogCount(), keys.length);
  assert.ok(keys.length > 300);
  for (const key of keys) {
    const p = getSpriteAnchor(key);
    const right = resolveSpritePlacement(key, 330, 422, 88);
    const left = resolveSpritePlacement(key, 330, 422, 88, true);
    close(right.topLeftX + right.drawWidth * p.feetAnchor.x, 330);
    close(right.topLeftY + right.drawHeight * p.feetAnchor.y, 422);
    close(left.topLeftX + left.drawWidth * (1 - p.feetAnchor.x), 330);
    close(right.opticalX + left.opticalX, 660);
    close(right.headX + left.headX, 660);
    close(left.opticalY, right.opticalY);
    close(right.opticalY, right.topLeftY + p.opticalCenter.y * right.drawHeight);
    close(right.headTopY, right.topLeftY + p.headAnchor.y * right.drawHeight);
    assert.deepEqual([right.pixiFeetAnchorX, right.pixiFeetAnchorY], [p.feetAnchor.x, p.feetAnchor.y]);
    assert.equal(right.shadowRy, Math.max(6, right.shadowRx * 0.25));
    assert.equal(right.shadowRx, Math.max(18, p.groundContactWidth * right.drawWidth * 0.56));
    assert.equal(left.shadowRx, right.shadowRx);
  }
});

test('legacy anchor metadata without a head point falls back to the bounding box and optical center', (t) => {
  const key = './assets/sprites/bobo.png',
    actor = getSpriteAnchor(key);
  const original = actor.headAnchor;
  delete actor.headAnchor;
  t.after(() => {
    actor.headAnchor = original;
  });
  const visual = resolveSpritePlacement(key, 440, 270, 120, true);
  close(visual.headX, visual.opticalX);
  close(visual.headTopY, visual.topLeftY + actor.bbox.y * visual.drawHeight);
});
