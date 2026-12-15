import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { layers } from './scene.mjs';

// Canonicalize visible scene attributes, never renderer IDs, JS source or shader text.
// The reference comes from the reviewed c7a015b branch using this CPU-only stage.
function transform(n) {
  return [n.x, n.y, n.scale.x, n.scale.y, n.rotation, n.alpha, n.visible, n.tint, n.blendMode];
}
function draw(n) {
  const record = transform(n);
  if (n.anchor && n.texture) record.push(n.texture.label, n.anchor.x, n.anchor.y);
  if (typeof n.text === 'string') record.push(n.text, n.style.fontSize);
  if (n.context?.instructions) {
    record.push(
      n.context.instructions.map((op) => [
        op.action,
        op.data.style?.color,
        op.data.style?.width,
        op.data.style?.alpha,
        op.data.path?.instructions.map((part) => [
          part.action,
          part.data.map((x) => (typeof x === 'object' && !Array.isArray(x) ? null : x)),
        ]),
      ]),
    );
  }
  if (n.children?.length) record.push(n.children.map(draw));
  return record;
}
function frame(s) {
  const { cameraRoot, cameraRig } = s.ctx;
  return [
    transform(cameraRig),
    transform(cameraRoot),
    ...[s.fighters.player, s.fighters.enemy].map((f) => [
      transform(f.visualWrap),
      transform(f.shadow),
      draw(f.sprite),
    ]),
    ...layers.map((k) => s.ctx[k].children.map(draw)),
    s.trace.slice(),
  ];
}

export async function renderSamples(s, times) {
  const hash = createHash('sha256');
  assert.ok(s.timeline, 'missing presentation timeline');
  const duration = s.timeline.duration();
  const add = (values) =>
    hash.update(
      JSON.stringify(values, (_key, x) => {
        if (typeof x !== 'number') return x;
        assert.ok(Number.isFinite(x), 'position or visual attribute must be finite');
        return Math.round(x * 1000) / 1000;
      }),
    );
  add(duration);
  add(frame(s));
  for (const time of times) {
    if (time >= duration) break;
    s.at(time);
    add(frame(s));
  }
  await s.end();
  add(frame(s));
  return hash.digest('hex');
}

export const throwTimes = [
  0.011, 0.065, 0.23, 0.39, 0.452, 0.498, 0.543, 0.686, 0.756, 0.82, 0.99, 1.08, 1.201, 1.25, 1.32, 1.478, 1.56,
  1.77, 1.9, 1.934, 1.99, 2.034, 2.124, 2.245, 2.365, 2.44, 2.58, 2.645, 2.76, 2.938, 3.145, 3.24, 3.512, 3.586,
  3.61, 3.68, 3.74, 3.855, 3.993, 4.12, 4.29, 4.355, 4.41, 4.486, 4.51, 4.61, 4.79, 4.904,
];
export const attackTimes = [
  0.024, 0.058, 0.098, 0.136, 0.166, 0.192, 0.213, 0.235, 0.254, 0.276, 0.301, 0.322, 0.346, 0.368, 0.391,
  0.416, 0.443, 0.463, 0.489, 0.51, 0.54, 0.571, 0.605, 0.632, 0.663, 0.689, 0.714, 0.742, 0.769, 0.803, 0.849,
  0.902, 0.94, 0.988, 1.041, 1.095, 1.179, 1.232, 1.303, 1.432, 1.585, 1.71,
];
