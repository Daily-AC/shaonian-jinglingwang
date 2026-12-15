// Restore each browser global after a Node test, including Node's own accessors.
export function browserGlobals(t, values) {
  const before = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete globalThis[key];
    else Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.after(() => {
    for (const key of Object.keys(values)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]);
      else delete globalThis[key];
    }
  });
}

export function events() {
  const handlers = new Map();
  return {
    addEventListener(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
    },
    removeEventListener(name, fn) {
      handlers.get(name)?.delete(fn);
    },
    dispatch(name, event = {}) {
      for (const fn of handlers.get(name) ?? []) fn(event);
    },
    count(name) {
      return handlers.get(name)?.size ?? 0;
    },
  };
}
