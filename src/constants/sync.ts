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
 * Set to 8 hours initially. Will be tuned based on instrumented delta data.
 */
export const WHOOP_CONSOLIDATION_GRACE_MS = 8 * 60 * 60 * 1000; // 8 hours
