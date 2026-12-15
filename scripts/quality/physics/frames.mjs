import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Hash only the public scene output. No renderer IDs, event closures or JS text.
// Round CPU floating-point noise away while keeping sub-pixel animation regressions.
function visual(node) {
  const row = [
    node.x,
    node.y,
    node.scale.x,
    node.scale.y,
    node.pivot?.x,
    node.pivot?.y,
    node.rotation,
    node.alpha,
    node.tint,
    node.visible,
    node.blendMode,
  ];
  if (node.texture?.label) row.push(node.texture.label, node.anchor?.x, node.anchor?.y);
  if (typeof node.text === 'string') row.push(node.text, node.style?.fontSize, node.style?.fill);
  if (node.context?.instructions)
    row.push(
      node.context.instructions.map((op) => {
        const style = op.data?.style;
        return [
          op.action,
          style?.color,
          style?.width,
          style?.alpha,
          style?.cap,
          style?.join,
          op.data?.path?.instructions.map((part) => [
            part.action,
            part.data.map((value) => (typeof value === 'object' && !Array.isArray(value) ? null : value)),
          ]),
        ];
      }),
    );
  if (node.geometry?.getBuffer) {
    const mesh = node.geometry.getBuffer('aPosition');
    if (mesh) row.push(Array.from(mesh.data));
  }
  if (node.children?.length) row.push(node.children.map(visual));
  return row;
}
export function frames() {
  const hash = createHash('sha256');
  const add = (value) =>
    hash.update(
      JSON.stringify(value, (_, x) => {
        if (typeof x !== 'number') return x;
        assert.ok(Number.isFinite(x), 'finite display attribute');
        return Math.round(x * 1000) / 1000;
      }),
    );
  return {
    frame(root) {
      add(visual(root));
    },
    add,
    digest() {
      return hash.digest('hex');
    },
  };
}
