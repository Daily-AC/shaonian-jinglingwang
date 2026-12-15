import assert from 'node:assert/strict';
import { test } from 'node:test';
import { globals } from './globals.mjs';
import { readClientBuildId } from '../../../src/utils/buildId.ts';
import { roundedRectPath } from '../../../src/utils/canvasHelpers.ts';

test('the entry version is extracted only from a matching script URL', (t) => {
  assert.equal(readClientBuildId(), null);
  let selected = null;
  const document = {
    querySelector(selector) {
      assert.equal(selector, 'script[type="module"][src*="/assets/index-"]');
      return selected;
    },
  };
  globals(t, { document });
  assert.equal(readClientBuildId(), null);
  for (const [src, expected] of [
    ['https://game.invalid/assets/index-A0_z-b9.js?cache=b', 'index-A0_z-b9.js'],
    ['./assets/index-x.js', 'index-x.js'],
    ['./assets/index-.js', null],
    ['./assets/index-0Xjs', null],
    ['./assets/index-A.1.js', null],
    ['./assets/index-app.mjs', null],
    ['./assets/index-app.css', null],
  ]) {
    selected = { src };
    assert.equal(readClientBuildId(), expected);
  }
});

function contour(...args) {
  const path = [];
  const ctx = {
    moveTo: (...xy) => path.push(['M', ...xy]),
    lineTo: (...xy) => path.push(['L', ...xy]),
    quadraticCurveTo: (...xy) => path.push(['Q', ...xy]),
    closePath: () => path.push(['Z']),
  };
  roundedRectPath(ctx, ...args);
  return path;
}

test('the old-WebView path emits a closed clockwise contour without starting a new path', () => {
  const outline = [
    ['M', 13, 5], ['L', 47, 5], ['Q', 51, 5, 51, 9],
    ['L', 51, 19], ['Q', 51, 25, 45, 25], ['L', 19, 25],
    ['Q', 11, 25, 11, 17], ['L', 11, 7], ['Q', 11, 5, 13, 5], ['Z'],
  ];
  const radii = [2, 4, 6, 8];
  for (const left of [true, false]) for (const top of [true, false]) {
    const args = [left ? 11 : 51, top ? 5 : 25, left ? 40 : -40, top ? 20 : -20];
    assert.deepEqual(contour(...args, radii), outline);
    assert.deepEqual(contour(...args, 5), contour(11, 5, 40, 20, [5, 5, 5, 5]));
  }
  assert.deepEqual(radii, [2, 4, 6, 8]);
});

test('invalid or nonpositive radii leave corners square, including flat shapes', () => {
  const square = [
    ['M', 1, 4], ['L', 9, 4], ['L', 9, 16], ['L', 1, 16], ['L', 1, 4], ['Z'],
  ];
  assert.deepEqual(contour(1, 4, 8, 12), square);
  for (const radius of [NaN, Infinity, -Infinity, -2, 0, [-1, NaN, Infinity, 0]]) {
    assert.deepEqual(contour(1, 4, 8, 12, radius), square);
  }
  assert.deepEqual(contour(1, 4, 8, 12, [0, 1, -4, 2]), [
    ['M', 1, 4], ['L', 8, 4], ['Q', 9, 4, 9, 5], ['L', 9, 16],
    ['L', 3, 16], ['Q', 1, 16, 1, 14], ['L', 1, 4], ['Z'],
  ]);
  assert.deepEqual(contour(0, 0, 0, 0, 20), [
    ['M', 0, 0], ['L', 0, 0], ['L', 0, 0], ['L', 0, 0], ['L', 0, 0], ['Z'],
  ]);
});

test('corner arcs cannot exceed half the short edge, even for fractional heights', () => {
  const capped = [
    ['M', 3.5, 2], ['L', 8.5, 2], ['Q', 11, 2, 11, 4.5],
    ['L', 11, 4.5], ['Q', 11, 7, 8.5, 7], ['L', 3.5, 7],
    ['Q', 1, 7, 1, 4.5], ['L', 1, 4.5], ['Q', 1, 2, 3.5, 2], ['Z'],
  ];
  assert.deepEqual(contour(1, 2, 10, 5, 40), capped);
  assert.deepEqual(contour(1, 2, 10, 5, [4, 8, 6, 10]), capped);
  assert.deepEqual(contour(3, 1, 6, 18, 70), contour(3, 1, 6, 18, [3, 3, 3, 3]));
});
