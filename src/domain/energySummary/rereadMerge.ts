/**
 * Pure merge/window helpers for the day-closure re-read (item 8).
 *
 * Extracted from DayClosureProvider so the provider-specific merge rule and the 48h correction
 * window can be unit-tested WITHOUT the native health reads (HealthKit / Health Connect). The
 * provider that calls these does the actual I/O; these functions only decide the final number.
 */

export type RereadProvider = 'apple' | 'health_connect' | string;

/**
 * Decide the final burned value from a re-read vs the stored value, per provider.
 *
 * - `reread == null` or `reread <= 0` → the re-read failed/was empty → keep `stored` (never worsen).
 * - APPLE → max(reread, stored): HealthKit's active+basal only accrues, so a smaller re-read is an
 *   incomplete/transient read, never a real downward correction.
 * - HEALTH_CONNECT → the re-read WINS, even if smaller: the full-window, brand-filtered re-read is
 *   the deduplicated truth; a smaller value means the stored one had duplicate-origin / partial-
 *   window inflation, so trusting the re-read IS the correction.
 * - any other provider → keep `stored` (Whoop is handled elsewhere; this never touches it).
 */
export function mergeRereadBurned(
  provider: RereadProvider,
  reread: number | null,
  stored: number | null,
): number | null {
  // Failed / empty re-read → never worsen what we had.
  if (reread == null || reread <= 0) return stored;

  if (provider === 'apple') {
    return stored != null ? Math.max(reread, stored) : reread;
  }
  if (provider === 'health_connect') {
    // Re-read wins even if lower (deduplicated truth).
    return reread;
  }
  // Unknown provider (incl. whoop) → don't touch.
  return stored;
}

/**
 * A closed Apple/HC day is still correctable while `now < window_end + graceMs` (48h). Pure so the
 * window logic can be tested without clocks/DB. Returns false when `windowEndISO` is null/invalid.
 */
export function isWithinCorrectionWindow(
  windowEndISO: string | null | undefined,
  nowMs: number,
  graceMs: number,
): boolean {
  if (!windowEndISO) return false;
  const end = new Date(windowEndISO).getTime();
  if (Number.isNaN(end)) return false;
  return nowMs < end + graceMs;
}
