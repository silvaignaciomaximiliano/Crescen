/**
 * Sync freshness thresholds — single source of truth.
 * Used by Dashboard (HoyScreen) and ConfigScreen to determine
 * when to warn about stale wearable data.
 */

/** Milliseconds without successful sync before data is considered stale */
export const STALE_THRESHOLD_MS = 6 * 60 * 60 * 1000; // 6 hours

/** Minimum time between re-syncs when returning from background/inactive */
export const MIN_RESYNC_MS = 30 * 1000; // 30 seconds

/**
 * Number of consecutive zero-calorie reads before considering Health permissions lost.
 * At 5-min intervals, 6 reads = 30 minutes of no data.
 * Garmin/Fitbit sync to Apple Health every 15-30 min, so at start of day
 * it's normal to see 5+ zeros before the first real value arrives.
 * Previous value of 3 (= 15 min) caused false "permissions revoked" alerts.
 * Only triggers if the user previously had data (avoids false positive on first use).
 */
export const HEALTH_ZERO_READS_THRESHOLD = 6;

/**
 * Grace window before closing an Apple Health / Health Connect day.
 * Data from these sources arrives with delay (watch syncs later, user opens Health app).
 * A day is eligible for closure only after window_end + CLOSURE_GRACE_MS.
 */
export const CLOSURE_GRACE_MS = 48 * 60 * 60 * 1000; // 48 hours

/**
 * Grace window for Whoop calorie consolidation.
 * After a cycle ends (cycle_ended_at set), Whoop may still update the total
 * kilojoules for several hours. During this window, calories_burned is updatable.
 * After the window, the value is frozen and the day can be closed.
 *
 * Only applies to Whoop. Apple Health / Health Connect use calendar days and
 * don't have deferred consolidation.
 *
 * ─── DO NOT LOWER OR REMOVE THIS WITHOUT MEASURING — READ THIS ────────────────
 * This window is NOT an arbitrary number. It is the PROTECTION against a Whoop
 * cycle changing value AFTER it first reports score_state = SCORED.
 *
 * Verified against Whoop's own docs (developer.whoop.com/docs/developing/user-data/cycle):
 * the cycle data model has an `updated_at` field, and Whoop documents that
 * resources get reprocessed/updated after first scoring. So "SCORED" is NOT
 * proven to be terminal — the kilojoule can still move. There is also NO webhook
 * for cycles (only workout/sleep/recovery), so we cannot be notified when it
 * settles; we only learn by polling.
 *
 * Therefore: closing by evidence (score_state = SCORED) does NOT replace this
 * window — it COMPLEMENTS it. SCORED tells us a value exists; the window guards
 * against that value being revised right after. A measurement of 17 days showed
 * the value at ≥8h matched the current value, i.e. the window is SUFFICIENT — it
 * did NOT prove a shorter window is safe. Before shortening: measure real scoring
 * timing (first_closed_score_state / first_closed_cycle_updated_at in
 * wearable_daily_metrics) AND confirm the value is stable post-SCORED. Swapping
 * this for a smaller number without that evidence just trades one guess for another.
 */
export const WHOOP_CONSOLIDATION_GRACE_MS = 8 * 60 * 60 * 1000; // 8 hours
