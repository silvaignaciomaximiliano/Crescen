/**
 * Trial anchor — single source of truth for WHEN the free trial starts and how
 * many days remain.
 *
 * ANCHOR: the trial is anchored to email confirmation (`email_confirmed_at`),
 * NOT account creation (`created_at`). With "Confirm email" enabled, a user who
 * takes days to confirm would otherwise burn trial days they couldn't use. The
 * anchor is the moment they can actually enter the app.
 *
 * FALLBACK: if `email_confirmed_at` is null/absent (legacy accounts, or an edge
 * case), fall back to `created_at` — same behavior as before, never operates on
 * an invalid date. Social login sets email_confirmed_at ≈ created_at, so it is
 * unaffected.
 *
 * ─── DUPLICATION NOTE ────────────────────────────────────────────────────────
 * The client (this module) and the ai-coach edge function (Deno) do NOT share a
 * module: tsconfig excludes supabase/**, and _shared is Deno-only. So ai-coach
 * REPLICATES trialDaysLeft() inline. THIS FILE IS THE SOURCE OF TRUTH — if you
 * change TRIAL_DAYS or the anchor logic, update ai-coach/index.ts to match, and
 * keep both covered by src/__tests__/trialAnchor.test.ts.
 */

export const TRIAL_DAYS = 7;

/** Whole days elapsed between two instants (floor), matching the prior calc. */
function daysBetween(fromMs: number, toMs: number): number {
  return Math.floor((toMs - fromMs) / 86_400_000);
}

/**
 * Resolve the trial anchor timestamp (ms). Prefers email confirmation; falls
 * back to account creation when confirmation is missing.
 */
export function trialAnchorMs(
  emailConfirmedAt: string | null | undefined,
  createdAt: string,
): number {
  const confirmed = emailConfirmedAt ? Date.parse(emailConfirmedAt) : NaN;
  if (!Number.isNaN(confirmed)) return confirmed;
  return Date.parse(createdAt);
}

/**
 * Days of trial left (never negative). 0 means the trial is over.
 * @param nowMs defaults to Date.now() — injectable for tests.
 */
export function trialDaysLeft(
  emailConfirmedAt: string | null | undefined,
  createdAt: string,
  nowMs: number = Date.now(),
): number {
  const anchor = trialAnchorMs(emailConfirmedAt, createdAt);
  if (Number.isNaN(anchor)) return 0; // no usable date at all → no trial
  const elapsed = daysBetween(anchor, nowMs);
  return Math.max(0, TRIAL_DAYS - elapsed);
}

/** True while the trial is still running. */
export function isTrialActive(
  emailConfirmedAt: string | null | undefined,
  createdAt: string,
  nowMs: number = Date.now(),
): boolean {
  return trialDaysLeft(emailConfirmedAt, createdAt, nowMs) > 0;
}
