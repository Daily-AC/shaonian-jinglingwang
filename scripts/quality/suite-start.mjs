import { writeFileSync } from 'node:fs';
import './hooks.mjs';

const id = process.env.ISLAND_SUITE_ID;
// A whole file runs in its own process. This includes any static initializers
// triggered by importing production modules from that test file.
if (!process.env.__STRYKER_ACTIVE_MUTANT__) {
  globalThis.__stryker__ = { currentTestId: id };
  process.on('exit', () => {
    writeFileSync(3, JSON.stringify(globalThis.__stryker__?.mutantCoverage?.perTest[id] ?? {}));
  });
}
