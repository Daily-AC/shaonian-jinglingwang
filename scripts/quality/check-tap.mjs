// Keep the complete TAP log in CI, but reject cancellation, empty files,
// incomplete runs and unexecuted cases even when Node exits successfully.
import { readFileSync } from 'node:fs';
import { totals } from './totals.mjs';
const output = readFileSync(0, 'utf8');
process.stdout.write(output);
if (!totals(output).passed) {
  console.error('Expected a nonempty run with every registered test passing.');
  process.exitCode = 1;
}
