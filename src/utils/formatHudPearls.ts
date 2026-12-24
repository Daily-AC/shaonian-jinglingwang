export interface FormattedHudPearls {
  display: string;
  exact: string;
  compact: boolean;
}

/**
 * Unified HUD pearl formatter shared by Overworld TrainerBar and CharSelect ribbon:
 * - Preserves full exact comma-separated numbers up through 9 digits (999,999,999).
 * - Switches to compact 亿 notation at >= 1,000,000,000 while returning exact value for aria-label.
 */
export function formatHudPearls(pearls: number): FormattedHudPearls {
  const safe = Number.isFinite(pearls) ? Math.max(0, Math.floor(pearls)) : 0;
  const exact = safe.toLocaleString();
  if (safe >= 1_000_000_000) {
    const yi = (safe / 100_000_000).toFixed(2).replace(/\.?0+$/, '');
    return { display: `${yi}亿`, exact, compact: true };
  }
  return { display: exact, exact, compact: false };
}
