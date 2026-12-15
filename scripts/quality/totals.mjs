// Read the Node test runner's root TAP diagnostics. A green exit code is
// insufficient if the runner discovered no assertions or omitted any cases.
export function totals(output) {
  const fields = Object.fromEntries(Array.from(output.matchAll(/^# (\w+) (\d+)\r?$/gm), ([, name, value]) => [name, Number(value)]));
  const { tests, pass, fail, skipped, cancelled, todo } = fields;
  // In file isolation mode Node emits one passing subtest whose *name is
  // the file path* even when no tests were registered. Do not credit it.
  const emptyFile = /^ok \d+ - [^\r\n]*\.test\.[cm]?[jt]sx?\r?$/m.test(output);
  return { tests, pass, fail, skipped, cancelled, todo, emptyFile,
    passed: !emptyFile && tests > 0 && pass === tests && fail === 0 && skipped === 0 && cancelled === 0 && todo === 0 };
}

// With node:test a stalled promise can cancel the suite before the outer
// process deadline. Neither cancellation nor a test deadline is a kill.
export function interrupted(output) {
  return totals(output).cancelled > 0 ||
    /^\s*failureType:\s*['"]?(?:testTimeoutFailure|cancelledByParent|testAborted)\b/m.test(output);
}
