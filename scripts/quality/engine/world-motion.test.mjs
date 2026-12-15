import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushRemoteSample, sampleRemotePosition } from '../../../src/engine/multiplayer.ts';

const point = (t, x, y = 0, moving = true, seq = undefined) => ({
  t,
  x,
  y,
  facing: 'right',
  dirY: 'f',
  moving,
  ...(seq === undefined ? {} : { seq }),
});
const resting = (x, y = 0) => ({
  x,
  y,
  facing: 'right',
  dirY: 'f',
  moving: false,
  vx: 0,
  vy: 0,
  snapped: false,
});
const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' differs from ' + expected);

test('old sequence numbers are discarded before teleport detection, while a new sequence may restart at zero', () => {
  const queue = [];
  const sample = point(10, 15, 20, true, 9);
  assert.equal(pushRemoteSample(queue, sample), false);
  sample.x = 100;
  assert.equal(queue[0].x, 15);
  for (const sequence of [8, 9]) {
    assert.equal(pushRemoteSample(queue, point(12, 600, 20, true, sequence)), false);
    assert.equal(queue.length, 1);
  }
  assert.equal(pushRemoteSample(queue, point(12, 45, 20, true, 0)), false);
  assert.equal(queue.at(-1).seq, 0);
  assert.equal(pushRemoteSample(queue, point(14, 265, 20, true, 1)), false);
  assert.equal(queue.length, 3);
  const jump = point(16, 485.01, 20, true, 2);
  assert.equal(pushRemoteSample(queue, jump), true);
  assert.deepEqual(queue, [jump]);
  assert.notEqual(queue[0], jump);
  assert.deepEqual(sampleRemotePosition(queue, 30), resting(485.01, 20));
});

test('delayed movement gets a departure anchor instead of animating across an idle gap', () => {
  const first = point(100, 7, 9, false);
  for (const delay of [200, 201, 1800]) {
    const points = [first];
    const next = { ...point(100 + delay, 20, 21), facing: 'left', dirY: 'b' };
    assert.equal(pushRemoteSample(points, next), false);
    assert.equal(points.length, delay === 200 ? 2 : 3);
    if (delay > 200) {
      assert.deepEqual(points[1], { ...first, facing: 'left', dirY: 'b', moving: true, t: next.t - 65 });
      const departure = sampleRemotePosition(points, next.t - 66, 0);
      assert.deepEqual([departure.x, departure.y, departure.moving], [7, 9, false]);
    }
  }
});

test('equal timestamps coalesce identical updates and retain changes in direction, pose or position', () => {
  const base = point(12, 14, 18, true, 2);
  const queue = [{ ...base }];
  pushRemoteSample(queue, { ...base, t: 11, seq: 3 });
  assert.deepEqual(queue, [{ ...base, seq: 3 }]);
  pushRemoteSample(queue, point(12, 14, 18));
  assert.equal(queue.at(-1).seq, 3);
  for (const patch of [{ x: 15 }, { y: 17 }, { facing: 'left' }, { dirY: 'b' }, { moving: false }]) {
    const points = [{ ...base }];
    pushRemoteSample(points, { ...base, ...patch, t: 10, seq: 5 });
    assert.equal(points.length, 2);
    assert.deepEqual(points[1], { ...base, ...patch, t: 13, seq: 5 });
  }
  const noSeq = [point(1, 0)];
  pushRemoteSample(noSeq, point(12, 14, 15, true, 0));
  assert.equal(noSeq.length, 2);
});

test('the ring keeps the latest eight samples and supports smaller caller limits', () => {
  for (const n of [2, 8]) {
    const points = [];
    for (let i = 0; i < 25; i++) {
      const latest = point(i * 10, i, i, true, i);
      if (n === 8) pushRemoteSample(points, latest);
      else pushRemoteSample(points, latest, n);
      assert.equal(points.length, Math.min(i + 1, n));
      assert.equal(points[0].x, Math.max(0, i - n + 1));
      assert.equal(points.at(-1).x, i);
    }
  }
});

test('playback accounts for network delay and comes to rest exactly at a stop', () => {
  assert.equal(sampleRemotePosition([], 0), null);
  const points = [
    point(100, 10, 18),
    point(200, 20, 24),
    { ...point(300, 16, 16, false), facing: 'left', dirY: 'b' },
  ];
  assert.deepEqual(sampleRemotePosition(points, 215), resting(10, 18));
  assert.deepEqual(sampleRemotePosition(points, 265), { ...resting(15, 21), moving: true, vx: 100, vy: 60 });
  assert.deepEqual(sampleRemotePosition(points, 365), {
    ...resting(18, 20),
    facing: 'left',
    dirY: 'b',
    moving: true,
    vx: -40,
    vy: -80,
  });
  for (const n of [415, 1400])
    assert.deepEqual(sampleRemotePosition(points, n), { ...resting(16, 16), facing: 'left', dirY: 'b' });
  assert.equal(sampleRemotePosition(points, 414.95).moving, false);
  assert.equal(sampleRemotePosition(points, 414.7).moving, true);
});

test('missing packets cannot extrapolate faster than 260 px/s, farther than 32 px, or past 160ms', () => {
  const fast = [point(0, 0), point(100, 30, 40)];
  const earlier = sampleRemotePosition(fast, 200, 0);
  close(earlier.x, 45.6);
  close(earlier.y, 60.8);
  close(earlier.vx, 156);
  close(earlier.vy, 208);
  assert.equal(earlier.moving, true);
  const capped = sampleRemotePosition(fast, 230, 0);
  close(capped.x, 49.2);
  close(capped.y, 65.6);
  assert.deepEqual([capped.moving, capped.vx, capped.vy], [false, 0, 0]);
  const normal = [point(100, 12), point(200, 22)];
  const boundary = sampleRemotePosition(normal, 360, 0),
    past = sampleRemotePosition(normal, 361, 0);
  assert.deepEqual(boundary, { ...resting(38), moving: true, vx: 100 });
  assert.deepEqual(past, resting(38));
  const tiny = [point(0, 0), point(1000, 6)];
  assert.equal(sampleRemotePosition(tiny, 500, 0).moving, false);
  assert.deepEqual(sampleRemotePosition(tiny, 1100, 0), resting(6.6));
});

test('interpolation stays in the segment and extrapolation remains bounded in every travel direction', () => {
  for (let k = 0; k < 48; k++) {
    const angle = (k * Math.PI) / 24;
    const x = 80 * Math.cos(angle),
      y = 80 * Math.sin(angle);
    const points = [point(0, 0), point(100, x, y)];
    const half = sampleRemotePosition(points, 50, 0);
    close(half.x, x / 2);
    close(half.y, y / 2);
    for (const delay of [1, 15, 125, 161, 900]) {
      const pose = sampleRemotePosition(points, 100 + delay, 0);
      const dx = pose.x - x,
        dy = pose.y - y;
      assert.ok(dx * x + dy * y >= 0);
      close(Math.hypot(dx, dy), Math.min(delay * 0.26, 32));
      assert.equal(pose.moving, delay * 0.26 <= 32);
    }
  }
});
