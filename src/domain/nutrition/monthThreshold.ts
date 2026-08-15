/**
 * Monthly macro threshold classification.
 *
 * A month is "cumplido" if the percentage of days meeting the daily goal
 * reaches or exceeds the user's configured threshold.
 *
 * Rules:
 * - threshold is a single number (1-100), not a range.
 * - Comparison is INCLUSIVE: exactly at threshold = cumplido.
 * - threshold = null → not classifiable (returns null).
 * - denom = 0 (no evaluable days) → not classifiable (returns null).
 * - NaN/non-finite pct or threshold → not classifiable (returns null).
 */

export interface MonthThresholdResult {
  /** null = not classifiable (no threshold defined, no data, or invalid input) */
  isGoodMonth: boolean | null;
}

/**
 * Classify a month's macro adherence against the user's threshold.
 *
 * @param pct       Percentage of evaluable days that met the daily goal (0-100, integer)
 * @param threshold User's configured threshold (1-100, integer, or null if not set)
 * @param denom     Number of evaluable days (days with data, excluding nodata)
 */
export function classifyMonthPct(
  pct: number,
  threshold: number | null,
  denom: number,
): MonthThresholdResult {
  // No threshold defined → can't classify
  if (threshold == null) return { isGoodMonth: null };

  // No evaluable days → can't classify (avoid 0/0 = NaN upstream)
  if (!denom || denom <= 0) return { isGoodMonth: null };

  // Non-finite values → can't classify
  if (!isFinite(pct) || !isFinite(threshold)) return { isGoodMonth: null };

  // Inclusive comparison: exactly at threshold counts as good
  return { isGoodMonth: pct >= threshold };
}
