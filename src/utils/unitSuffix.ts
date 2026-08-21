import { fmtNum } from './format';

/**
 * Format a quantity with its unit suffix.
 * Centralizes the g/ml display logic — use this instead of hardcoding "g".
 *
 * @param value - numeric quantity (grams or milliliters)
 * @param unit - 'g' | 'ml' | undefined (defaults to 'g')
 * @returns formatted string, e.g. "200 ml" or "120g"
 */
export function unitSuffix(value: number, unit?: 'g' | 'ml'): string {
  return `${fmtNum(value)}${unit === 'ml' ? ' ml' : 'g'}`;
}
