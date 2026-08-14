/**
 * Calculate the derived_date for a daily energy summary.
 *
 * Rules (documented in migration SQL COMMENT):
 * - Whoop: reuses cycleToDateKey logic (window_start + 12h → local date)
 * - Apple / Health Connect: calendar date of window_start in user's local TZ
 * - Manual: user-provided date (pass-through)
 *
 * derived_date is used ONLY for queries and ordering, NOT for aggregation.
 * The temporal window (window_start / window_end) is the source of truth for aggregation.
 */
import { cycleToDateKey } from '../../utils/dateKeys';
import type { ActiveDay } from './types';

/**
 * Given a provider and a window start timestamp, returns the YYYY-MM-DD
 * date that this measurement day corresponds to.
 *
 * Deterministic: same (provider, windowStart) always returns the same result.
 */
export function calculateDerivedDate(
  provider: ActiveDay['provider'],
  windowStart: Date,
  manualDate?: string,
): string {
  switch (provider) {
    case 'whoop':
      // Reuse existing heuristic: cycle.start + 12h → local date
      return cycleToDateKey(windowStart.toISOString());

    case 'apple':
    case 'health_connect': {
      // Calendar date in the user's local timezone
      const offset = windowStart.getTimezoneOffset();
      const local = new Date(windowStart.getTime() - offset * 60_000);
      return local.toISOString().split('T')[0];
    }

    case 'manual':
      if (!manualDate) throw new Error('Manual provider requires explicit date');
      return manualDate;
  }
}
