/**
 * Clone JSON-safe game state without failing on older WebKit / iOS Safari (<15.4)
 * where global `structuredClone` is not yet defined.
 */
export function safeClone<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}
