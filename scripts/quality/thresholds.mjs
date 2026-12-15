// Gate on integer counts. Display percentages can round away a surviving
// mutant or a single untested branch in a large release.
const metrics = ['lines', 'statements', 'functions', 'branches'];
export function fullyCovered(summary) {
  if (!summary?.statements?.total) return false;
  return metrics.every((name) => {
    const counts = summary[name];
    return Number.isSafeInteger(counts?.total) && counts.total >= 0 && counts.covered === counts.total;
  });
}

export function coverageGate(values, scope) {
  if (values.gate === undefined) return scope;
  if (values.gate !== 'changed' || !values.base || scope !== 'repository') {
    throw Error('--gate changed requires --base and the complete production and test inventory.');
  }
  return 'changed';
}

export function mutationVerdict(mutants) {
  const counts = {};
  for (const m of mutants) counts[m.status] = (counts[m.status] ?? 0) + 1;
  const killed = counts.Killed ?? 0;
  const total = mutants.length;
  // Ignored, unfinished or failed jobs must be resolved before signing off.
  const complete = Object.keys(counts).every(k => ['Killed', 'Survived', 'Timeout', 'NoCoverage'].includes(k));
  const ok = total > 0 && complete && killed * 100 > 95 * total;
  return { counts, total, killed, percent: total ? 100 * killed / total : null, ok };
}
