import { writeFileSync } from 'node:fs';
import './hooks.mjs';

const id = process.env.ISLAND_SUITE_ID;
const activeMutant = process.env.__STRYKER_ACTIVE_MUTANT__;
// Every import belongs to the isolated file invocation, even if it runs before
// the first test callback. Count actual executions of a mutant separately.
globalThis.__stryker__ = activeMutant === undefined
  ? { currentTestId: id }
  : { activeMutant, hitCount: 0, hitLimit: Number.MAX_SAFE_INTEGER };
process.on('exit', () => {
  const state = globalThis.__stryker__;
  const result = activeMutant === undefined
    ? state?.mutantCoverage?.perTest[id] ?? {}
    : { id: state?.activeMutant, hits: state?.hitCount };
  writeFileSync(3, JSON.stringify(result));
});
