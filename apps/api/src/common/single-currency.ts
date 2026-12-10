/**
 * A scalar money total only exists when every row is in one currency. Mixed currencies have no total
 * (null): they are never added together, and callers show the per-currency rows instead.
 */
export function singleCurrencyTotal<T extends { currency: string }>(rows: T[], amount: (row: T) => number): number | null {
  if (new Set(rows.map((r) => r.currency)).size > 1) return null;
  return rows.reduce((sum, row) => sum + amount(row), 0);
}
