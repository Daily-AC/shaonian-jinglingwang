import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, mount, unmount } from '../dom.mjs';
import { SplashLiveFx } from '../../../src/components/splash/SplashLiveFx.tsx';

// Record draw operations at the actual Canvas2D boundary. The art and all
// animation geometry come from the running React component.
class Surface {
  layers = [];
  strokes = [];
  fills = [];
  state = {};
  save() { this.layers.push([this.strokeStyle, this.fillStyle, this.lineWidth, this.globalAlpha, this.state]); }
  restore() {
    assert.ok(this.layers.length, 'balanced draw state');
    [this.strokeStyle, this.fillStyle, this.lineWidth, this.globalAlpha, this.state] = this.layers.pop();
  }
  setTransform(...matrix) { this.matrix = matrix; }
  clearRect(...box) { this.bounds = box; this.strokes = []; this.fills = []; }
  translate(x, y) { this.state = { ...this.state, x, y }; }
  rotate(angle) { this.state = { ...this.state, angle }; }
  beginPath() { this.points = []; }
  closePath() { this.points.push(['close']); }
  point(kind, ...values) {
    assert.ok(values.every(Number.isFinite), 'finite canvas coordinates');
    assert.ok(this.points.length < 160, 'bounded detail per path');
    this.points.push([kind, ...values]);
  }
  moveTo(...xy) { this.point('move', ...xy); }
  lineTo(...xy) { this.point('line', ...xy); }
  arc(...a) { this.point('arc', ...a); }
  createRadialGradient(...radii) {
    const stops = [];
    return { radii, stops, addColorStop: (at, color) => stops.push([at, color]) };
  }
  stroke() {
    assert.ok(this.strokes.length < 8, 'bounded work per frame');
    this.strokes.push({ points: this.points, color: this.strokeStyle, width: this.lineWidth, alpha: this.globalAlpha });
  }
  fill() {
    this.fills.push({ points: this.points, style: this.fillStyle, alpha: this.globalAlpha, ...this.state });
  }
}

const round = n => Math.round(n * 1000) / 1000;
const rounded = items => items.map(round);
const stats = () => window.__SNJLW_SPLASH_FX__.getStats();

function scene(t, { dpr = 1, reduced = false, quality = '', unavailable = false, match = 'supported' } = {}) {
  const old = window.devicePixelRatio;
  window.devicePixelRatio = dpr;
  document.documentElement.dataset.snjlwQuality = quality;
  let smallMotion = reduced;
  if (match !== 'missing') window.matchMedia = query => {
    if (match === 'throws') throw Error('Browser rejects query');
    return { matches: smallMotion && query === '(prefers-reduced-motion: reduce)' };
  };
  t.after(() => {
    window.devicePixelRatio = old;
    delete window.matchMedia;
    delete document.documentElement.dataset.snjlwQuality;
  });
  const surfaces = [];
  const frames = new Map();
  let id = 0;
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', name => {
    assert.equal(name, '2d');
    const surface = new Surface();
    surfaces.push(surface);
    return unavailable ? null : surface;
  });
  t.mock.method(performance, 'now', () => 100);
  t.mock.method(window, 'requestAnimationFrame', fn => { frames.set(++id, fn); return id; });
  t.mock.method(window, 'cancelAnimationFrame', handle => frames.delete(handle));
  const update = mount(SplashLiveFx, { orbHovered: false, burstSeq: 0 });
  return {
    surfaces, frames, update,
    reduce(value) { smallMotion = value; },
    at(ms) {
      assert.equal(frames.size, 1);
      const [key, fn] = frames.entries().next().value;
      frames.delete(key);
      act(() => fn(100 + ms));
    },
  };
}

test('fireworks retain their three sky landmarks, eight-sided glints and rising embers', t => {
  const fx = scene(t, { dpr: 3 });
  const [sky, orb, foreground] = fx.surfaces;
  const canvases = all('canvas');
  assert.deepEqual(canvases.map(c => c.className), [
    'spsd-fx-canvas spsd-fx-sunburst', 'spsd-fx-canvas spsd-fx-orb-electric',
    'spsd-fx-canvas spsd-fx-foreground',
  ]);
  for (const layer of canvases) {
    assert.equal(layer.getAttribute('aria-hidden'), 'true');
    assert.deepEqual([layer.width, layer.height], [2560, 1440]);
  }
  for (const surface of fx.surfaces) {
    assert.deepEqual(surface.matrix, [2,0,0,2,0,0]);
    assert.deepEqual(surface.bounds, [0,0,1280,720]);
    assert.equal(surface.layers.length, 0);
  }
  assert.deepEqual(stats(), { frames: 1, fps: 0, reducedMotion: false, orbHovered: false });
  assert.deepEqual(sky.strokes.map(s => s.color), ['#ff9db6', '#80e8ff']);
  assert.deepEqual(sky.strokes[0].points[0], ['move', 823, 74]);
  assert.equal(sky.strokes[0].alpha, 0.94);
  assert.deepEqual(orb.strokes.map(s => s.points.length), [50,44,34]);
  assert.ok(orb.fills[0].style.stops.length === 4);
  fx.at(500);
  assert.deepEqual(sky.strokes.map(s => round(s.alpha)), [0.689, 0]);
  fx.at(937.5);
  assert.equal(sky.strokes.length, 1);
  const [firework] = sky.strokes;
  assert.equal(firework.points.length, 52);
  assert.equal(firework.width, 1.9);
  assert.equal(firework.alpha, 0.47);
  const inner = [];
  const outer = [];
  for (let i = 0; i < firework.points.length; i += 2) {
    const [move, x, y] = firework.points[i];
    const [line, endX, endY] = firework.points[i+1];
    assert.equal(move, 'move');
    assert.equal(line, 'line');
    assert.equal(round(Math.hypot(x - 823, y - 82)), 57.4);
    assert.equal(round(Math.hypot(endX - 823, endY - 85.25)), 70);
    assert.ok(y < 200 && endY < 200);
    inner.push(rounded([x, y]));
    outer.push(rounded([endX, endY]));
  }
  assert.deepEqual(inner[0], [880.4, 82]);
  assert.deepEqual(outer[0], [893, 85.25]);
  assert.deepEqual(outer[13], [753, 85.25]);
  assert.ok(outer[1][1] > outer[0][1]);
  assert.equal(new Set(outer.map(point => point.join(','))).size, 26);
  assert.deepEqual(foreground.fills.slice(0, 2).map(g => rounded([g.x, g.y])), [
    [282.88, 424.8], [282.88, 424.8],
  ]);
  const embers = foreground.fills.filter(g => g.points[0]?.[0] === 'arc');
  assert.equal(embers.length, 7);
  assert.deepEqual(rounded(embers[0].points[0].slice(1, 4)), [965.211,125.034,2.638]);
  assert.deepEqual(rounded(embers[1].points[0].slice(1, 4)), [934.38,113.363,1.274]);
  fx.at(1540);
  assert.deepEqual(sky.strokes.map(s => s.color), ['#ff9db6', '#ffd378']);
  assert.deepEqual(foreground.fills.slice(0, 2).map(g => [g.style, g.points.length]), [
    ['#FFFFFF',9], ['#FFF39A',9],
  ]);
  fx.at(2000);
  assert.equal(sky.strokes.length, 1);
  const [gold] = sky.strokes;
  assert.equal(gold.color, '#ffd378');
  assert.equal(round((gold.points[1][1] + gold.points[27][1]) / 2), 998);
  assert.equal(round(gold.points[1][2]), 162.356);
  fx.at(3000);
  assert.deepEqual(sky.strokes.map(s => s.color), ['#80e8ff', '#ffd378']);
  assert.equal(round(sky.strokes[0].points[0][1]), 325.527);
  assert.equal(round(sky.strokes[0].points[0][2]), 208.395);
  assert.equal(stats().frames, 6);
});

test('hover sparks animate once, decay and stop requesting frames on unmount', t => {
  const fx = scene(t, { match: 'missing' });
  const [sky, orb] = fx.surfaces;
  const restingCount = orb.fills.length;
  const radius = orb.fills[0].points[0][3];
  t.mock.method(Math, 'random', () => 0.2);
  fx.update({ orbHovered: true, burstSeq: 1 });
  fx.at(20);
  assert.equal(stats().orbHovered, true);
  assert.equal(orb.fills.length, restingCount + 19);
  assert.ok(orb.fills[0].points[0][3] > radius);
  fx.at(40);
  assert.equal(orb.fills.length, restingCount + 19);
  t.mock.method(Math, 'random', () => 0.65);
  fx.at(100);
  assert.equal(orb.fills.length, restingCount + 20);
  fx.update({ orbHovered: false });
  for (let ms = 150; ms <= 1050; ms += 50) fx.at(ms);
  assert.equal(orb.fills.length, restingCount);
  assert.ok(stats().fps > 0);
  assert.equal(stats().orbHovered, false);
  assert.ok(sky.strokes.length > 0);
  const before = stats().frames;
  const late = [...fx.frames.values()][0];
  unmount();
  assert.equal(window.__SNJLW_SPLASH_FX__, undefined);
  assert.equal(fx.frames.size, 0);
  late(1300);
  assert.equal(fx.frames.size, 0);
  assert.ok(before > 10);
});

for (const mode of ['system', 'smooth']) {
  test('reduced motion from ' + mode + ' leaves a single frame with a recognizable start control', t => {
    const fx = scene(t, { dpr: 0, reduced: mode === 'system', quality: mode === 'smooth' ? 'smooth' : '' });
    assert.equal(fx.frames.size, 0);
    assert.deepEqual(stats(), { frames:1, fps:0, reducedMotion:true, orbHovered:false });
    assert.equal(fx.surfaces[0].strokes.length, 0);
    assert.equal(fx.surfaces[1].strokes.length, 3);
    assert.equal(fx.surfaces[2].fills.length, 0);
    assert.equal(all('canvas')[0].width, 1280);
    unmount();
    assert.equal(window.__SNJLW_SPLASH_FX__, undefined);
  });
}

test('a motion preference change while mounted suppresses the moving layers', t => {
  const fx = scene(t);
  fx.reduce(true);
  fx.at(200);
  assert.equal(stats().reducedMotion, true);
  assert.equal(fx.surfaces[0].strokes.length, 0);
  assert.equal(fx.surfaces[2].fills.length, 0);
  fx.reduce(false);
  fx.at(350);
  assert.ok(fx.surfaces[0].strokes.length > 0);
});

test('missing 2D capability is inert, and broken matchMedia is not fatal', t => {
  const unavailable = scene(t, { unavailable: true });
  assert.equal(unavailable.frames.size, 0);
  assert.equal(window.__SNJLW_SPLASH_FX__, undefined);
});

test('an older browser with throwing matchMedia can still animate', t => {
  const standard = scene(t, { match: 'throws' });
  assert.equal(stats().reducedMotion, false);
  standard.at(180);
  assert.equal(stats().frames, 2);
});

test('slow-moving stars leave the top of the frame, reappear below and fade out at the edges', t => {
  const fx = scene(t);
  const foreground = fx.surfaces[2];
  const stars = () => foreground.fills.filter(p => p.points.length === 9 && p.points[0][0] === 'move');
  fx.at(9000);
  assert.equal(round(stars().at(-1).y), 65.953);
  fx.at(11000);
  assert.equal(round(stars().at(-1).y), 564.003);
  fx.at(16500);
  assert.equal(stars().length, 13);
  assert.ok(stars().every(p => p.alpha > 0.01 && p.alpha <= 1));
  const detached = window.__SNJLW_SPLASH_FX__.getStats;
  unmount();
  const host = globalThis.window;
  try {
    delete globalThis.window;
    assert.equal(detached().reducedMotion, true);
  } finally { globalThis.window = host; }
});
