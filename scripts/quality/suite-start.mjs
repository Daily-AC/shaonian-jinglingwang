import { writeFileSync } from 'node:fs';
import './hooks.mjs';

const id = process.env.ISLAND_SUITE_ID;
const activeMutant = process.env.__STRYKER_ACTIVE_MUTANT__;
// Every import belongs to the isolated file invocation, even if it runs before
// the first test callback. Count actual executions of a mutant separately.
globalThis.__stryker__ = activeMutant === undefined
  ? { currentTestId: id }
  : { activeMutant, hitCount: 0, hitLimit: Number.MAX_SAFE_INTEGER };
// An exception thrown during module evaluation may precede the TAP header.
// node:test can rethrow a module bootstrap failure from its own exception
// handler (Node exit code 7), bypassing normal exit listeners. Record only
// the already executed switches and leave all exception handling to Node.
let recorded = false;
function report(crashed) {
  if (recorded) return;
  const state = globalThis.__stryker__;
  const result = activeMutant === undefined
    ? state?.mutantCoverage?.perTest[id] ?? {}
    : { id: state?.activeMutant, hits: state?.hitCount, crashed };
  writeFileSync(3, JSON.stringify(result));
  recorded = true;
}
process.on('uncaughtExceptionMonitor', () => report(true));
process.on('exit', () => report(false));
