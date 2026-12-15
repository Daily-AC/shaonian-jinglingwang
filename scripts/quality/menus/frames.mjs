import { act, unmount } from '../dom.mjs';

// Advance one display frame at a time independently of interval-driven clocks.
export function frames(t) {
  const queue = new Map();
  let now = 0;
  let id = 0;
  const original = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  t.mock.method(performance, 'now', () => now);
  globalThis.requestAnimationFrame = cb => { queue.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = token => queue.delete(token);
  t.after(() => {
    unmount();
    [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = original;
  });
  return ms => act(() => {
    now += ms;
    const batch = [...queue.values()];
    queue.clear();
    for (const run of batch) run(now);
  });
}
