import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Record only the renderer's public Canvas operations. Quantize sub-pixel
// floats for stable frame comparisons across CPU architectures.
export function drawingSurface() {
  const trace = [];
  const stack = [];
  const object = { globalAlpha: 1 };
  const record = (op, ...values) => {
    if (trace.length > 100_000) throw new Error('Unbounded draw loop');
    for (const v of values) if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Invalid coordinate in ' + op);
    trace.push([op, ...values]);
  };
  const methods = ['save','restore','translate','rotate','scale','strokeRect','fillRect','drawImage',
    'beginPath','closePath','arc','ellipse','lineTo','moveTo','quadraticCurveTo','bezierCurveTo',
    'fill','stroke','clearRect','strokeText','fillText','createRadialGradient','createLinearGradient'];
  const ctx = new Proxy(object, {
    get(target, key) {
      if (!methods.includes(key)) return target[key];
      return (...args) => {
        if (key === 'drawImage') args[0] = args[0].src;
        record(key, ...args);
        if (key === 'save') stack.push({...target});
        if (key === 'restore') {
          assert.ok(stack.length, 'Canvas restore without save');
          Object.assign(target, stack.pop());
        }
        if (key.endsWith('Gradient')) return {addColorStop: (offset,color)=>record('stop',offset,color)};
      };
    },
    set(target,key,value) {
      record(key, typeof value === 'object' ? 'gradient' : value);
      target[key] = value;
      return true;
    },
  });
  const calls = (kind) => trace.filter(ent => ent[0] === kind).map(ent => ent.slice(1));
  const digest = () => createHash('sha256').update(JSON.stringify(trace, (_, x) =>
    typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)).digest('hex');
  const reset = () => {
    assert.equal(stack.length, 0, 'A render leaked its canvas transform');
    trace.length = 0;
  };
  return { trace, ctx, calls, digest, reset };
}
